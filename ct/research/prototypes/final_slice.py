# -*- coding: utf-8 -*-
"""Финальная нарезка: полосы таблицы + метки-якоря + сборка цельных картинок заданий."""
import sys, os, re, json
sys.path.insert(0,'/tmp/phys_agent')
import numpy as np, cv2
import libp, slice2, lab
BASE='/tmp/phys_agent'; SITE='/home/tofu/Документы/ctweb'
HTHRS=(0.30,0.26,0.22,0.20,0.18,0.15,0.12)

def page_geom(year,pn,normalize):
    im,work,words=slice2.page_data(year,pn,normalize)
    rows=libp.rows_of(work,0.30)
    if len(rows)<3: return None
    x0,x1=libp.table_extent(work,rows[0],rows[-1])
    if x1-x0<0.5*work.shape[1]: x0,x1=int(0.02*work.shape[1]),int(0.98*work.shape[1])
    vls=slice2.page_vlines(work,rows[0],rows[-1])
    if len(vls)>=2:
        l=vls[0]+3; r=vls[1]-4
    else:
        l=x0+4; r=x0+int(0.09*(x1-x0))
    if r-l<30 or r-l>0.35*(x1-x0):
        l=x0+4; r=x0+int(0.09*(x1-x0))
    return dict(im=im,work=work,words=words,x0=x0,x1=x1,lab_l=l,lab_r=r)

def page_bands(year,pn,normalize,hthr,geom):
    work=geom['work']; rows=libp.rows_of(work,hthr)
    out=[]
    for i in range(len(rows)-1):
        t,b=rows[i]+2,rows[i+1]-2
        if b-t<30: continue
        ws=[]
        for wd in geom['words']:
            if t<=wd['t']<b:
                d=dict(wd); d['l']=wd['l']-geom['x0']
                if d['l']>=-4: ws.append(d)
        txt=slice2.text_of(ws)
        out.append(dict(t=t,b=b,pg=pn,text=txt,words=ws))
    return out

def classify(bands):
    for b in bands:
        txt=(b['text'] or '').strip()
        if slice2.HEADER.match(txt):
            b['kind']='header'; continue
        letters=len(re.findall(r'[А-Яа-яЁёA-Za-z]',txt))
        if re.match(r'^\s*[1-5]\s*[)\].]',txt) or letters<15 or txt.count('|')>=3:
            b['kind']='cont'; continue
        m=re.search(r'[А-Яа-яЁёA-Za-z]',txt)
        if m and m.group(0).islower(): b['kind']='cont'
        else: b['kind']='task'
    return bands

def collect(year,v,hthr,normalize,with_labels=True):
    c=libp.CFG[year]; p0=c['var1']+(v-1)*c['npages']
    geoms={}; bands=[]
    for pn in range(p0,p0+c['npages']):
        g=page_geom(year,pn,normalize)
        if g is None: continue
        geoms[pn]=g
        bs=classify(page_bands(year,pn,normalize,hthr,g))
        if with_labels:
            for b in bs:
                b['label']=lab.lab_ocr(g['work'],b['t'],b['b'],g['lab_l'],g['lab_r'])
        bands.extend(bs)
    return bands,geoms

def assign(year,bands):
    c=libp.CFG[year]; NA,NB=c['partA'],c['partB']; E=NA+NB
    cands=[b for b in bands if b['kind']=='task']
    cands.sort(key=lambda b:(b['pg'],b['t']))
    slots=[None]*E
    exp_part='A'; exp=1
    def slot_idx(part,num):
        return (num-1) if part=='A' else (NA+num-1)
    pending=[]
    for b in cands:
        labb=b.get('label')
        if labb:
            part,num=labb
            if 1<=num<= (NA if part=='A' else NB):
                idx=slot_idx(part,num)
                # ожидаемая позиция
                cur_idx=slot_idx(exp_part,exp)
                if idx==cur_idx and slots[idx] is None:
                    slots[idx]=b; pending=[]
                    exp+=1
                    if exp_part=='A' and exp>NA: exp_part='B'; exp=1
                    continue
                if idx>cur_idx:
                    # заполнить пропуски ожидаемыми pending-полосами по порядку
                    k=cur_idx
                    while k<idx and pending:
                        bb=pending.pop(0); slots[k]=bb; k+=1
                    slots[idx]=b; pending=[]
                    # обновить exp
                    exp_part,exp = ('A', idx+1) if idx<NA else ('B', idx-NA+1)
                    if exp_part=='A' and exp>NA: exp_part='B'; exp=1
                    if exp_part=='B' and exp>NB: exp=NB+1
                    continue
                # idx<cur_idx: дубликат/ошибка — в pending
                pending.append(b); continue
        pending.append(b)
    # остатки pending — в свободные слоты
    k=0
    for b in pending:
        while k<E and slots[k] is not None: k+=1
        if k<E: slots[k]=b; k+=1
    return slots

def save_images(year,v,bands,geoms,slots):
    c=libp.CFG[year]; NA,NB=c['partA'],c['partB']; E=NA+NB
    d=os.path.join(SITE,'assets/physics',str(year),str(v)); os.makedirs(d,exist_ok=True)
    # верх следующего задания (task-полосы) на странице
    tasks=sorted([b for b in bands if b['kind']=='task'],key=lambda b:(b['pg'],b['t']))
    out=[]; gap=0
    for i in range(E):
        part='A' if i<NA else 'B'; num=i+1 if i<NA else i-NA+1
        b=slots[i]; img=None
        if b is None:
            gap+=1; out.append(dict(part=part,num=num,img=None,pg=None,lab=None)); continue
        g=geoms[b['pg']]; x0,right=g['x0'],g['x1']
        # исключить колонку-шаблон
        ws=g['words']; cands=[wd['l'] for wd in ws if wd['l']>x0+0.62*(right-x0) and re.match(r'^[1-5][\).]?$',wd['x'].strip())]
        if len(cands)>=8:
            right=min(right,int(np.percentile(cands,5))-8)
        if right-x0<0.5*(g['x1']-x0): right=g['x1']
        nxt=None
        for b2 in tasks:
            if b2['pg']==b['pg'] and b2['t']>b['t']+5:
                if nxt is None or b2['t']<nxt: nxt=b2['t']
        y1=(nxt-3) if nxt else b['b']
        crop=g['im'][max(0,b['t']-3):max(0,y1), x0:right]
        if crop.size>0:
            if crop.shape[1]>1000:
                sc=1000.0/crop.shape[1]; crop=cv2.resize(crop,None,fx=sc,fy=sc,interpolation=cv2.INTER_AREA)
            fn=f'{"a" if part=="A" else "b"}{num}.jpg'
            cv2.imwrite(os.path.join(d,fn),crop,[cv2.IMWRITE_JPEG_QUALITY,72])
            img=f'assets/physics/{year}/{v}/{fn}'
        out.append(dict(part=part,num=num,img=img,pg=b['pg'],lab=b.get('label')))
    return out,gap

def process(year,v,save=True,verbose=False):
    c=libp.CFG[year]; E=c['partA']+c['partB']; norm=(year==2021)
    best=None
    for hthr in HTHRS:
        bands,geoms=collect(year,v,hthr,norm)
        slots=assign(year,bands)
        filled=sum(1 for s in slots if s)
        if verbose: print('  hthr',hthr,'cands',len([b for b in bands if b['kind']=='task']),'filled',filled,'/',E,flush=True)
        if best is None or filled>best[0]: best=(filled,hthr,bands,geoms,slots)
        if filled==E: break
    filled,hthr,bands,geoms,slots=best
    out,gap=save_images(year,v,bands,geoms,slots)
    rep=dict(year=year,variant=v,expected=E,hthr=hthr,filled=filled,gaps=gap,
             labels=sum(1 for b in bands if b['kind']=='task' and b.get('label')))
    return out,rep,bands

if __name__=='__main__':
    import time
    years=[int(x) for x in sys.argv[1:]] or list(range(2010,2027))
    os.makedirs(BASE+'/slices',exist_ok=True)
    for y in years:
        for v in (1,2,3):
            t0=time.time()
            try:
                out,rep,bands=process(y,v)
                json.dump(dict(report=rep,tasks=out),open(f'{BASE}/slices/{y}-{v}.json','w',encoding='utf-8'),ensure_ascii=False)
                print(y,v,rep,'%.0fs'%(time.time()-t0),flush=True)
            except Exception as e:
                print(y,v,'FAIL',e,flush=True)
