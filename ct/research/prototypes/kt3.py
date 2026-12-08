import cv2, numpy as np, re, sys, subprocess, tempfile, os
from collections import Counter
sys.path.insert(0,'/tmp/rus_agent')
import tp, kt

def ocr(img,psm=7,wl=None):
    with tempfile.NamedTemporaryFile(suffix='.png',delete=False) as f:
        cv2.imwrite(f.name,img); n=f.name
    cmd=['tesseract',n,'stdout','-l','rus','--psm',str(psm)]
    if wl: cmd+=['-c','tessedit_char_whitelist='+wl]
    r=subprocess.run(cmd,capture_output=True,text=True)
    os.unlink(n)
    return ' '.join(r.stdout.split())

def band_rows(img, thr=55, merge=8, minh=12):
    h,w=img.shape
    ink=(img<thr).astype(np.uint8); prof=ink.sum(axis=1)
    on=prof>max(3,w*0.006)
    bs=[];s=None
    for i,v in enumerate(on):
        if v and s is None:s=i
        elif not v and s is not None:bs.append((s,i-1));s=None
    if s is not None:bs.append((s,h-1))
    m=[]
    for b in bs:
        if m and b[0]-m[-1][1]<=merge: m[-1]=(m[-1][0],b[1])
        else:m.append(b)
    return [b for b in m if b[1]-b[0]>=minh]

def cell_A(img,y0,y1,x0,x1):
    H,W=img.shape
    y0=max(0,y0);y1=min(H,y1);x0=max(0,x0);x1=min(W,x1)
    cands=[]
    for pad in (2,4,6,8,10,12):
        sub=img[y0+pad:y1-pad, x0+pad:x1-pad]
        if sub.size==0 or sub.shape[0]<8: continue
        _,bw=cv2.threshold(sub,0,255,cv2.THRESH_BINARY_INV+cv2.THRESH_OTSU)
        n,lab,stats,_=cv2.connectedComponentsWithStats(bw,8)
        keep=np.zeros_like(bw)
        for i in range(1,n):
            x,y,ww,hh,area=stats[i]
            if area<3: continue
            if ww>0.75*sub.shape[1] or hh>0.9*sub.shape[0]: continue
            keep[lab==i]=255
        rr=np.where(keep.sum(1)>0)[0]; cc=np.where(keep.sum(0)>0)[0]
        if len(rr)==0 or len(cc)==0: continue
        c=sub[max(0,rr.min()-4):rr.max()+5, max(0,cc.min()-4):cc.max()+5]
        _,c=cv2.threshold(c,0,255,cv2.THRESH_BINARY+cv2.THRESH_OTSU)
        if c.shape[0]<50: c=cv2.resize(c,None,fx=2,fy=2,interpolation=cv2.INTER_CUBIC)
        t=ocr(c,7,'123456,')
        if not re.search(r'[1-6]',t): t=ocr(c,8,'123456,')
        d=sorted(set(int(ch) for ch in t if ch in '123456'))
        if d:
            cands.append(tuple(d))
            if cands.count(tuple(d))>=2: return ','.join(str(x) for x in d)
    if not cands: return ''
    c=Counter(cands); top=c.most_common()
    cand=[k for k,n in top if n==top[0][1]]
    pick=max(cand,key=len)
    return ','.join(str(x) for x in pick)

def cell_label(img,y0,y1,x0,x1):
    H,W=img.shape
    y0=max(0,y0);y1=min(H,y1);x0=max(0,x0);x1=min(W,x1)
    for pad in (4,7,10):
        sub=img[y0+pad:y1-pad, x0+pad:x1-pad]
        if sub.shape[0]<8: continue
        _,bw=cv2.threshold(sub,0,255,cv2.THRESH_BINARY_INV+cv2.THRESH_OTSU)
        rr=np.where(bw.sum(1)>0)[0]; cc=np.where(bw.sum(0)>0)[0]
        if len(rr)==0: continue
        c=sub[max(0,rr.min()-3):rr.max()+4, max(0,cc.min()-3):cc.max()+4]
        _,c=cv2.threshold(c,0,255,cv2.THRESH_BINARY+cv2.THRESH_OTSU)
        if c.shape[0]<50: c=cv2.resize(c,None,fx=2,fy=2,interpolation=cv2.INTER_CUBIC)
        t=ocr(c,7,'АВAB0123456789., ')
        if t.strip(): return t.strip()
    return ''

def cell_B(img,y0,y1,x0,x1):
    H,W=img.shape
    y0=max(0,y0);y1=min(H,y1);x0=max(0,x0);x1=min(W,x1)
    cands=[]
    for pad in (3,6,10,14):
        sub=img[y0+pad:y1-pad, x0+pad:x1-pad]
        if sub.size==0 or sub.shape[0]<8: continue
        _,bw=cv2.threshold(sub,0,255,cv2.THRESH_BINARY_INV+cv2.THRESH_OTSU)
        n,lab,stats,_=cv2.connectedComponentsWithStats(bw,8)
        keep=np.zeros_like(bw)
        for i in range(1,n):
            x,y,ww,hh,area=stats[i]
            if area<3: continue
            if ww>0.75*sub.shape[1] or hh>0.9*sub.shape[0]: continue
            keep[lab==i]=255
        rr=np.where(keep.sum(1)>0)[0]; cc=np.where(keep.sum(0)>0)[0]
        if len(rr)==0: continue
        c=sub[max(0,rr.min()-4):rr.max()+5, max(0,cc.min()-4):cc.max()+5]
        _,c=cv2.threshold(c,0,255,cv2.THRESH_BINARY+cv2.THRESH_OTSU)
        if c.shape[0]<50: c=cv2.resize(c,None,fx=2,fy=2,interpolation=cv2.INTER_CUBIC)
        t=ocr(c,6)
        if not t.strip(): t=ocr(c,7)
        if t.strip(): cands.append(re.sub(r'\s+',' ',t).strip())
    if not cands: return ''
    return Counter(cands).most_common(1)[0][0]

def parse_key_auto(path,dpi=300):
    img=cv2.imread(path,0)
    if img is None: return {'error':'nofile'}
    img,ang=tp.deskew(img)
    xs=kt.pick_columns(kt.vertical_lines(img,180),6)
    if len(xs)<5:
        for thr in (200,210,160,150,220,140):
            xs=kt.pick_columns(kt.vertical_lines(img,thr),6)
            if len(xs)>=5: break
    if len(xs)<4: return {'error':'grid %s'%xs}
    h,w=img.shape
    bands=band_rows(img)
    if not bands: return {'error':'nobands'}
    regions=[]
    for i,(a,b) in enumerate(bands):
        top=(bands[i-1][1]+a)//2 if i>0 else max(0,a-12)
        bot=(b+bands[i+1][0])//2 if i+1<len(bands) else min(h,b+12)
        regions.append((top,bot))
    labels=[cell_label(img,max(0,t-3),min(h,b+3),xs[0],xs[1]) for t,b in regions]
    seq=[tp.label_candidate(l) for l in labels]
    maxA=max([q[1] for q in seq if q and q[0]=='A'],default=0)
    maxB=max([q[1] for q in seq if q and q[0]=='B'],default=0)
    return {'angle':ang,'xs':xs,'regions':regions,'labels':labels,'seq':seq,'maxA':maxA,'maxB':maxB,'img_shape':(h,w)}

def windows_combo(t):
    t=t.replace(' ','').upper()
    res=set()
    for i in range(0,max(0,len(t)-7)):
        w=t[i:i+8]
        n=normalize_combo(w)
        if re.fullmatch(r'([АБВГ][1-6]){4}',n): res.add(n)
    return res

def normalize_combo(t):
    CL={'А':'А','A':'А','Б':'Б','6':'Б','b':'Б','В':'В','B':'В','Г':'Г','T':'Г','Т':'Г','7':'Г'}
    CD={'1':'1','2':'2','3':'3','4':'4','5':'5','6':'6','З':'3','з':'3','б':'6','Ь':'5','S':'5','Е':'5'}
    out=''
    for i,ch in enumerate(t.replace(' ','').upper()):
        out+=(CL.get(ch,ch) if i%2==0 else CD.get(ch,ch))
    return out

def parse_key(path, partA=None, partB=None, dpi=300):
    base=parse_key_auto(path,dpi)
    if 'error' in base: return base
    regions=base['regions']; seq=base['seq']; labels=base['labels']
    img=cv2.imread(path,0); img,_=tp.deskew(img)
    h,w=img.shape; xs=base['xs']
    if partA is None: partA=base['maxA'] or 30
    if partB is None: partB=base['maxB'] or 10
    def hc(i):
        if i<0 or i>=len(seq): return None
        return seq[i]
    best=None
    for start in range(0,min(len(regions),14)):
        strict=0
        for k in range(min(partA,10)):
            q=hc(start+k)
            if q and q[0]=='A' and q[1]==k+1: strict+=1
        key=(strict,-abs(start))
        if best is None or key>best[0]: best=(key,start)
    start=best[1] if best else 4
    arows=regions[start:start+partA]
    if len(arows)<partA:
        return {'error':'A short %d/%d'%(len(arows),partA)}
    # trim trailing footer/number rows
    endn=len(regions)
    for _ in range(4):
        if endn-1<=start+partA-1: break
        l=labels[endn-1] or ''
        if re.fullmatch(r'\d{1,3}',l.strip()) or l.strip()=='':
            endn-=1
        else: break
    bstart=None
    for j in range(start+partA,min(endn,start+partA+5)):
        q=hc(j)
        if q and q[0]=='B':
            bstart=j-int(q[1]>=1)+ (q[1]-1)*0  # placeholder
            bstart=j-(q[1]-1)
            break
        if 'Часть' in (labels[j] or ''):
            bstart=j+1; break
    if bstart is None or bstart<start+partA:
        bstart=endn-partB
    if bstart<start+partA: bstart=start+partA
    brows=regions[bstart:bstart+partB]
    if len(brows)<partB:
        return {'error':'B short %d/%d'%(len(brows),partB)}
    def cellsA(region):
        t,b=region
        return [cell_A(img,max(0,t+1),min(h,b-1),xs[ci],xs[ci+1]) for ci in range(1,min(4,len(xs)-1))]
    def cellsB(region):
        t,b=region
        vals=[]
        for ci in range(1,min(4,len(xs)-1)):
            v=cell_B(img,max(0,t+1),min(h,b-1),xs[ci],xs[ci+1])
            if re.search(r'[АБВГ]\s*[1-6]\s*[АБВГ]',v.replace(' ','')):
                nc=normalize_combo(v)
                if re.fullmatch(r'([АБВГ][1-6]){4}',nc): v=nc
                else:
                    ws=windows_combo(v)
                    if len(ws)==1: v=list(ws)[0]
            vals.append(v)
        return vals
    A=[{'label':labels[start+i] if start+i<len(labels) else '','vals':cellsA(r)} for i,r in enumerate(arows)]
    B=[{'label':labels[bstart+i] if bstart+i<len(labels) else '','vals':cellsB(r)} for i,r in enumerate(brows)]
    return {'angle':base['angle'],'xs':xs,'A':A,'B':B,'maxA':base['maxA'],'maxB':base['maxB'],'start':start,'bstart':bstart,'nregions':len(regions)}
