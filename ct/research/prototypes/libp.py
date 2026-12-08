# -*- coding: utf-8 -*-
import os, re, glob, subprocess, json, sys
import numpy as np, cv2

BASE='/tmp/phys_agent'
CFG={
 2010: dict(partA=18, partB=12, var1=4,  npages=5, ans=54, dpi=300),
 2011: dict(partA=18, partB=12, var1=4,  npages=4, ans=44, dpi=300),
 2012: dict(partA=18, partB=12, var1=4,  npages=4, ans=44, dpi=300),
 2013: dict(partA=18, partB=12, var1=2,  npages=4, ans=38, dpi=300),
 2014: dict(partA=18, partB=12, var1=3,  npages=4, ans=43, dpi=300),
 2015: dict(partA=18, partB=12, var1=4,  npages=4, ans=44, dpi=300),
 2016: dict(partA=18, partB=12, var1=3,  npages=5, ans=53, dpi=180),
 2017: dict(partA=18, partB=12, var1=2,  npages=4, ans=38, dpi=300),
 2018: dict(partA=18, partB=12, var1=3,  npages=5, ans=53, dpi=300),
 2019: dict(partA=18, partB=12, var1=6,  npages=4, ans=46, dpi=300),
 2020: dict(partA=20, partB=12, var1=5,  npages=5, ans=56, dpi=300),
 2021: dict(partA=18, partB=14, var1=2,  npages=5, ans=52, dpi=300),
 2022: dict(partA=18, partB=14, var1=3,  npages=4, ans=43, dpi=200),
 2023: dict(partA=10, partB=20, var1=5,  npages=4, ans=46, dpi=300),
 2024: dict(partA=10, partB=20, var1=2,  npages=4, ans=42, dpi=300),
 2025: dict(partA=10, partB=20, var1=4,  npages=4, ans=2,  dpi=300),
 2026: dict(partA=10, partB=20, var1=2,  npages=4, ans=43, dpi=300),
}

def run(cmd):
    return subprocess.run(cmd, shell=True, capture_output=True, text=True)

def page_gray(year, pageno, dpi=None):
    dpi=dpi or CFG[year]['dpi']
    d=f'{BASE}/hi/{year}/d{dpi}_p{pageno:04d}'
    if os.path.exists(d+'.png'):
        return cv2.imread(d+'.png',0)
    os.makedirs(f'{BASE}/hi/{year}', exist_ok=True)
    run(f'pdftoppm -f {pageno} -l {pageno} -r {dpi} -gray {BASE}/ph_{year}.pdf {d}_tmp')
    fs=glob.glob(d+'_tmp-*.pgm')
    if not fs: raise RuntimeError(f'render fail {year} {pageno}')
    im=cv2.imread(fs[0],0)
    cv2.imwrite(d+'.png', im)
    for f in fs: os.remove(f)
    return im

def deskew_fast(im, maxdim=1100):
    h,w=im.shape
    sc=min(1.0, maxdim/max(h,w))
    small=cv2.resize(im,None,fx=sc,fy=sc,interpolation=cv2.INTER_AREA) if sc<1 else im.copy()
    bg=cv2.GaussianBlur(small,(0,0),20)
    small=np.clip(cv2.divide(small,bg,scale=255),0,255).astype(np.uint8)
    bw=(small<205).astype(np.float32)
    best=(0.0,-1.0)
    for ang in np.arange(-2.0,2.01,0.25):
        M=cv2.getRotationMatrix2D((small.shape[1]/2,small.shape[0]/2),ang,1.0)
        rot=cv2.warpAffine(bw,M,(small.shape[1],small.shape[0]),flags=cv2.INTER_NEAREST,borderValue=0)
        s=float(rot.sum(1).var())
        if s>best[1]: best=(float(ang),s)
    ang=best[0]
    if abs(ang)>=0.3:
        M=cv2.getRotationMatrix2D((w/2,h/2),ang,1.0)
        im=cv2.warpAffine(im,M,(w,h),flags=cv2.INTER_CUBIC,borderValue=255)
    return im, ang

def ocr_tsv(img, psm=6, extra=''):
    pid=os.getpid()
    tmp=f'{BASE}/_t_{pid}.png'; cv2.imwrite(tmp,img)
    out=f'{BASE}/_t_{pid}'
    run(f'tesseract {tmp} {out} -l rus --psm {psm} {extra} tsv')
    return parse_tsv(out+'.tsv')

def ocr_text(img, psm=6, extra=''):
    pid=os.getpid()
    tmp=f'{BASE}/_t2_{pid}.png'; cv2.imwrite(tmp,img)
    r=run(f'tesseract {tmp} stdout -l rus --psm {psm} {extra}')
    return r.stdout

def parse_tsv(path):
    words=[]
    if not os.path.exists(path): return words
    with open(path,encoding='utf-8',errors='replace') as f:
        for ln in f.read().splitlines()[1:]:
            c=ln.split('\t')
            if len(c)<12: continue
            try: conf=float(c[10])
            except: continue
            txt=c[11].strip()
            if not txt or conf<0: continue
            words.append({'l':int(c[6]),'t':int(c[7]),'w':int(c[8]),'h':int(c[9]),'c':conf,'x':txt})
    return words

def rows_of(im, hthr=0.28, thr=200):
    bw=(im<thr).astype(np.uint8); h,w=bw.shape
    hk=cv2.getStructuringElement(cv2.MORPH_RECT,(max(20,w//25),1))
    hor=cv2.morphologyEx(bw,cv2.MORPH_OPEN,hk)
    rp=hor.astype(np.uint32).sum(1)
    idx=[i for i in range(h) if rp[i]>w*hthr]
    out=[]
    for x in idx:
        if out and x-out[-1][-1]<=8: out[-1].append(x)
        else: out.append([x])
    return [int(np.mean(g)) for g in out]

def table_extent(im, y0=None, y1=None):
    h,w=im.shape
    y0=0 if y0 is None else y0; y1=h if y1 is None else y1
    bw=(im<200).astype(np.uint8)
    hk=cv2.getStructuringElement(cv2.MORPH_RECT,(max(30,w//12),1))
    hor=cv2.morphologyEx(bw[y0:y1,:],cv2.MORPH_OPEN,hk)
    segs=[]
    for yy in np.where(hor.sum(1)>0)[0]:
        xr=np.where(hor[yy]>0)[0]
        if len(xr)>0:
            segs.append((int(xr.min()),int(xr.max())))
    segs=[sg for sg in segs if sg[1]-sg[0] > 0.5*w]
    if len(segs)<2: return int(0.02*w), int(0.98*w)
    starts=sorted(sg[0] for sg in segs); ends=sorted(sg[1] for sg in segs)
    x0=int(np.percentile(starts,5)); x1=int(np.percentile(ends,95))
    if x1-x0 < 0.55*w: return int(0.02*w), int(0.98*w)
    return max(0,x0-4), min(w-1,x1+6)

CONF={'Л':'1','l':'1','I':'1','З':'3','з':'3','б':'6','О':'0','о':'0','Э':'9','?':'7','Т':'7','Г':'1'}
LABEL=re.compile(r'^[«»"\'`|.\-—_]{0,2}\s*([АAВB])\s*[.,:]?\s*([0-9A-Za-zА-Яа-я]{1,2})\s*[.,:;|]?$')
def parse_label(s):
    if not s: return None
    m=LABEL.match(s.strip())
    if not m: return None
    num=''.join(CONF.get(c,c) for c in m.group(2))
    if not num.isdigit(): return None
    n=int(num)
    if not 1<=n<=30: return None
    return ('A' if m.group(1) in 'АA' else 'B'), n

def label_tokens(im, xlim=0.22, normalize=False, psm=6):
    work=im
    if normalize:
        bg=cv2.GaussianBlur(im,(0,0),25)
        work=np.clip(cv2.divide(im,bg,scale=255),0,255).astype(np.uint8)
    h,w=work.shape
    ws=ocr_tsv(work,psm=psm)
    out=[]
    for wd in ws:
        if wd['l'] > w*xlim: continue
        lab=parse_label(wd['x'])
        if lab:
            out.append((wd['t'], wd['t']+wd['h'], wd['l'], lab, wd['x']))
    out.sort()
    # убрать дубликаты по близкому y
    ded=[]
    for it in out:
        if ded and abs(it[0]-ded[-1][0]) < 0.4*(it[1]-it[0]+1): continue
        ded.append(it)
    return ded, work
