# -*- coding: utf-8 -*-
"""Полная нарезка заданий физики как цельных картинок + сборка physics-data.js."""
import sys, os, re, json
sys.path.insert(0,'/tmp/phys_agent')
import numpy as np, cv2
import libp, slice2

BASE='/tmp/phys_agent'; SITE='/home/tofu/Документы/ctweb'
HTHRS=(0.30,0.26,0.22,0.20,0.18,0.15,0.12)

def band_list(year,v,hthr,normalize):
    c=libp.CFG[year]; p0=c['var1']+(v-1)*c['npages']
    bands=[]
    for pn in range(p0,p0+c['npages']):
        bs,im,ext,rows=slice2.page_items(year,pn,hthr,normalize=normalize,do_label=False)
        for b in bs: b['pg']=pn
        bands.extend(bs)
    return bands

def classify(bands):
    out=[]
    for b in bands:
        txt=(b['text'] or '').strip()
        if slice2.HEADER.match(txt):
            b['kind']='header'; out.append(b); continue
        letters=len(re.findall(r'[А-Яа-яЁёA-Za-z]',txt))
        pipes=txt.count('|')
        if re.match(r'^\s*[1-5]\s*[)\].]',txt) or letters<15 or pipes>=3:
            b['kind']='cont'
        else:
            m=re.search(r'[А-Яа-яЁёA-Za-z]',txt)
            first=m.group(0) if m else ''
            if first.islower():
                b['kind']='cont'
            else:
                b['kind']='task'
        out.append(b)
    return out

def segment(year,v,hthr,normalize):
    bands=classify(band_list(year,v,hthr,normalize))
    return bands

def fit_tasks(bands, E):
    tasks=[b for b in bands if b['kind']=='task']
    conts=[b for b in bands if b['kind']=='cont']
    if len(tasks)>E:
        # лишние: наименее "задачные" (мало букв) -> в продолжения
        def rank(b):
            txt=(b['text'] or '').strip()
            m=re.search(r'[А-Яа-яЁёA-Za-z]',txt)
            first=m.group(0) if m else ''
            low=0 if first.isupper() else 1
            return (low, len(re.findall(r'[А-Яа-яЁёA-Za-z]',txt)), b['b']-b['t'])
        extra=sorted(tasks,key=rank)[:len(tasks)-E]
        ids={id(b) for b in extra}
        tasks=[b for b in tasks if id(b) not in ids]
    elif len(tasks)<E:
        need=E-len(tasks)
        promo=sorted(conts,key=lambda b:-(b['b']-b['t']))[:need]
        ids={id(b) for b in promo}
        for i,b in enumerate(bands):
            if id(b) in ids: b['kind']='task'
        tasks=[b for b in bands if b['kind']=='task']
        tasks.sort(key=lambda b:(b['pg'],b['t']))
    return tasks

def crop_all(year,v,bands,tasks,save=True):
    c=libp.CFG[year]; NA,NB=c['partA'],c['partB']; E=NA+NB
    d=os.path.join(SITE,'assets/physics',str(year),str(v))
    if save: os.makedirs(d,exist_ok=True)
    out=[]
    allb=sorted([b for b in bands if b['kind']!='header'],key=lambda b:(b['pg'],b['t']))
    taskb=sorted([b for b in bands if b['kind']=='task'],key=lambda b:(b['pg'],b['t']))
    for i,tb in enumerate(tasks[:E]):
        part='A' if i<NA else 'B'; num=i+1 if i<NA else i-NA+1
        pg=tb['pg']
        im,work,words=slice2.page_data(year,pg,(year==2021))
        x0=tb.get('x0',0); x1=tb.get('right',work.shape[1])
        if (not x1) or (not x0) or x1-x0<0.4*work.shape[1]:
            x0,x1=0,work.shape[1]
        nxt=None
        for b2 in taskb:
            if b2['pg']==pg and b2['t']>tb['t']+5:
                if nxt is None or b2['t']<nxt: nxt=b2['t']
        y1=(nxt-3) if nxt else tb['b']
        # если следующего задания на странице нет — низ таблицы
        if nxt is None:
            pn_rows=libp.rows_of(slice2.page_data(year,pg,(year==2021))[1],hthr=tb.get('hthr',0.30))
            if len(pn_rows)>1: y1=min(work.shape[0], pn_rows[-1]-2)
        crop=im[max(0,tb['t']-3):max(0,y1), x0:x1]
        img=None
        if crop.size>0:
            if crop.shape[1]>1000:
                sc=1000.0/crop.shape[1]; crop=cv2.resize(crop,None,fx=sc,fy=sc,interpolation=cv2.INTER_AREA)
            fn=f'{"a" if part=="A" else "b"}{num}.jpg'
            if save: cv2.imwrite(os.path.join(d,fn),crop,[cv2.IMWRITE_JPEG_QUALITY,72])
            img=f'assets/physics/{year}/{v}/{fn}'
        out.append(dict(part=part,num=num,img=img,letters=len(re.findall(r'[А-Яа-яЁёA-Za-z]',tb['text'] or '')),pg=pg,t=tb['t'],b=tb['b'],x0=x0,x1=x1))
    return out

def process(year,v,verbose=False):
    c=libp.CFG[year]; E=c['partA']+c['partB']; norm=(year==2021)
    best=None
    for hthr in HTHRS:
        bands=segment(year,v,hthr,norm)
        n=len([b for b in bands if b['kind']=='task'])
        if verbose: print('  try hthr',hthr,'tasks',n,flush=True)
        diff=abs(n-E)
        if best is None or diff<best[0]: best=(diff,hthr,bands)
        if diff==0: break
    diff,hthr,bands=best
    for b in bands: b['hthr']=hthr
    tasks=fit_tasks(bands,E)
    tasks.sort(key=lambda b:(b['pg'],b['t']))
    if len(tasks)>E: tasks=tasks[:E]
    out=crop_all(year,v,bands,tasks)
    rep=dict(year=year,variant=v,expected=E,hthr=hthr,found=len(tasks),gap=E-len(tasks))
    return out,rep


if __name__=='__main__':
    import time
    years=[int(x) for x in sys.argv[1:]] or list(range(2010,2027))
    os.makedirs(BASE+'/slices',exist_ok=True)
    for y in years:
        for v in (1,2,3):
            t0=time.time()
            try:
                out,rep=process(y,v)
                json.dump(dict(report=rep,tasks=out),open(f'{BASE}/slices/{y}-{v}.json','w',encoding='utf-8'),ensure_ascii=False)
                print(y,v,'found',rep['found'],'/',rep['expected'],'hthr',rep['hthr'],'%.0fs'%(time.time()-t0),flush=True)
            except Exception as e:
                print(y,v,'FAIL',e,flush=True)
