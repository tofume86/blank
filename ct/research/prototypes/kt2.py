import cv2, numpy as np, re, sys, subprocess, tempfile, os
from collections import Counter
sys.path.insert(0,'/tmp/rus_agent')
import tp
import kt as _kt

def vlines(img):
    return _kt.pick_columns(_kt.vertical_lines(img,180),6)

def bands_of(img, thr=110, merge_gap=14, min_h=15):
    h,w=img.shape
    ink=(img<thr).astype(np.uint8)
    prof=ink.sum(axis=1)
    on=prof>max(3,w*0.008)
    bs=[];s=None
    for i,v in enumerate(on):
        if v and s is None: s=i
        elif not v and s is not None: bs.append((s,i-1)); s=None
    if s is not None: bs.append((s,h-1))
    out=[]
    for b in bs:
        if out and b[0]-out[-1][1]<=merge_gap: out[-1]=(out[-1][0],b[1])
        else: out.append(b)
    return [(a,b) for a,b in out if b-a>=min_h]

def ocr(img,psm=7,wl=None):
    with tempfile.NamedTemporaryFile(suffix='.png',delete=False) as f:
        cv2.imwrite(f.name,img); n=f.name
    cmd=['tesseract',n,'stdout','-l','rus','--psm',str(psm)]
    if wl: cmd+=['-c','tessedit_char_whitelist='+wl]
    r=subprocess.run(cmd,capture_output=True,text=True)
    os.unlink(n)
    return ' '.join(r.stdout.split())

def cell(img,y0,y1,x0,x1,pads=(4,7,10,13,16,20),kind='A'):
    H,W=img.shape
    y0=max(0,y0);y1=min(H,y1);x0=max(0,x0);x1=min(W,x1)
    res=[]
    for pad in pads:
        sub=img[y0+pad:y1-pad, x0+pad:x1-pad]
        if sub.size==0: continue
        _,bw=cv2.threshold(sub,0,255,cv2.THRESH_BINARY_INV+cv2.THRESH_OTSU)
        n,lab,stats,_=cv2.connectedComponentsWithStats(bw,8)
        keep=np.zeros_like(bw)
        for i in range(1,n):
            x,y,ww,hh,area=stats[i]
            if area<3: continue
            if ww>0.72*sub.shape[1] or hh>0.85*sub.shape[0]: continue
            keep[lab==i]=255
        rows=np.where(keep.sum(1)>0)[0]; cols=np.where(keep.sum(0)>0)[0]
        if len(rows)==0: continue
        c=sub[max(0,rows.min()-5):rows.max()+6, max(0,cols.min()-5):cols.max()+6]
        _,c=cv2.threshold(c,0,255,cv2.THRESH_BINARY+cv2.THRESH_OTSU)
        if c.shape[0]<50: c=cv2.resize(c,None,fx=2,fy=2,interpolation=cv2.INTER_CUBIC)
        if kind=='A':
            for psm in (7,8,13,6):
                t=ocr(c,psm,'123456,')
                if re.search(r'[1-6]',t): break
        elif kind=='label':
            t=ocr(c,7,'АВAB0123456789., ')
        else:
            t=ocr(c,6)
            if not t.strip(): t=ocr(c,7)
            if not t.strip(): t=ocr(c,13)
        res.append(t)
    if kind=='A':
        sets=[]
        for v in res:
            d=sorted(set(int(ch) for ch in v if ch in '123456'))
            if d: sets.append(tuple(d))
        if not sets: return ''
        c=Counter(sets); top=c.most_common()
        cand=[k for k,n in top if n==top[0][1]]
        pick=max(cand,key=len)
        return ','.join(str(d) for d in pick)
    if kind=='label':
        for v in res:
            if v.strip(): return v.strip()
        return ''
    norm=[]
    for v in res:
        v=re.sub(r'\s+',' ',v).strip()
        if v: norm.append(v)
    if not norm: return ''
    c=Counter(norm)
    return c.most_common(1)[0][0]

def parse_key(path, partA, partB, dpi=300):
    img=cv2.imread(path,0)
    if img is None: return {'error':'nofile'}
    img,ang=tp.deskew(img)
    xs=vlines(img)
    if len(xs)<5:
        for thr in (200,210,160,150):
            xs=_kt.pick_columns(_kt.vertical_lines(img,thr),6)
            if len(xs)>=5: break
    if len(xs)<4: return {'error':'grid %s'%xs}
    h,w=img.shape
    bands=bands_of(img)
    if not bands: return {'error':'no bands'}
    # find start row: label header A1
    start=None
    for i,(a,b) in enumerate(bands):
        lab=cell(img,a,b,xs[0],xs[1],kind='label')
        hc=tp.header_candidate(lab)
        if hc and hc[0]=='A' and 1<=hc[1]<=5:
            start=i; break
    if start is None:
        # fallback: first band whose label starts with А
        for i,(a,b) in enumerate(bands):
            lab=cell(img,a,b,xs[0],xs[1],kind='label')
            if lab.strip().startswith('А'): start=i;break
    if start is None: start=4
    want=partA+partB
    body=bands[start:]
    # trim trailing bands beyond count
    if len(body)<want:
        return {'error':'bands short %d<%d'%(len(body),want)}
    body=body[:want]
    # if multi-line rows merged into one band, bands count may be short; handled above
    A=[];B=[]
    for i,(a,b) in enumerate(body):
        kind='A' if i<partA else 'B'
        vals=[]
        for ci in range(1,min(4,len(xs)-1)):
            vals.append(cell(img,a,b,xs[ci],xs[ci+1],kind=kind))
        lab=cell(img,a,b,xs[0],xs[1],kind='label')
        if kind=='A':
            vals=[v if re.fullmatch(r'[1-6](,[1-6])*',v or '') else (v or '') for v in vals]
            A.append({'label':lab,'vals':vals})
        else:
            B.append({'label':lab,'vals':vals})
    return {'angle':ang,'xs':xs,'A':A,'B':B}
