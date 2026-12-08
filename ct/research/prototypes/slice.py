# -*- coding: utf-8 -*-
import sys, os, re, json
sys.path.insert(0,'/tmp/phys_agent')
import numpy as np, cv2
import libp

BASE='/tmp/phys_agent'
SITE='/home/tofu/Документы/ctweb'
MARK=re.compile(r'^[1-5lI][\)\].]$')

def template_x0(band_words, body_w):
    xs=[]
    for words in band_words:
        ws=sorted(words,key=lambda w:(w['t'],w['l']))
        for i,w in enumerate(ws):
            t=w['x'].strip()
            m1=re.match(r'^([1-5])[\).]\s*([1-5])[;.,]?$',t)
            if m1 and m1.group(1)==m1.group(2): xs.append(w['l']); continue
            if not MARK.match(t): continue
            n='1' if t[0] in 'lI' else t[0]
            for w2 in ws[i+1:i+5]:
                if w2['l']-w['l']>170: break
                if abs((w2['t']+w2['h']/2)-(w['t']+w['h']/2))<=max(w['h'],w2['h'])*0.6:
                    m2=re.match(r'^([1-5])[;.,]?$',w2['x'].strip())
                    if m2 and m2.group(1)==n:
                        xs.append(w['l']); break
    xs=[x for x in xs if x>0.5*body_w]
    if len(xs)<5: return None
    bins={}
    for x in xs: bins.setdefault(x//50,[]).append(x)
    best=max(bins.values(),key=len)
    if len(best)<5: return None
    return int(np.min(best))

def text_of(words, conf=40):
    ws=[]
    for wd in words:
        if wd['c']>=conf: ws.append(wd)
    if not ws: return ''
    ws.sort(key=lambda z:(z['t'],z['l']))
    lines=[]
    for wd in ws:
        placed=False
        for ln in lines:
            if abs(wd['t']-ln['t'])<max(12,wd['h']*0.6):
                ln['w'].append(wd); placed=True; break
        if not placed: lines.append(dict(t=wd['t'],w=[wd]))
    lines.sort(key=lambda l:l['t'])
    return ' '.join(' '.join(x['x'] for x in sorted(l['w'],key=lambda y:y['l'])) for l in lines)

HEADER=re.compile(r'^(ЧАСТЬ|Часть|ВАРИАНТ|Вариант|ЦЕНТРАЛИ|ЦЭ|ЦТ|Ответы|ОТВЕТЫ|Задание)')
def page_segments(year,pn,hthr,normalize=False):
    im=libp.page_gray(year,pn); im,_=libp.deskew_fast(im)
    work=im
    if normalize:
        bg=cv2.GaussianBlur(im,(0,0),25)
        work=np.clip(cv2.divide(im,bg,scale=255),0,255).astype(np.uint8)
    rows=libp.rows_of(work,hthr=hthr)
    if len(rows)<3: return [], im, work, (0,work.shape[1]), []
    w=work.shape[1]
    x0,x1=libp.table_extent(work, rows[0], rows[-1])
    if x1-x0<0.5*w: x0,x1=int(0.02*w),int(0.98*w)
    bands=[]
    for i in range(len(rows)-1):
        t,b=rows[i]+2,rows[i+1]-2
        if b-t<30: continue
        words=libp.ocr_tsv(work[t:b,x0:x1],psm=6)
        bands.append(dict(t=t,b=b,words=words))
    tx0=template_x0([bd['words'] for bd in bands], x1-x0) if bands else None
    right=min(x1,tx0-8) if tx0 else x1
    if right-x0<0.4*w: right=x1
    segs=[]
    for bd in bands:
        cells=[wd for wd in bd['words'] if wd['c']>=30]
        labels=[]
        for wd in cells:
            if len(wd['x'])>6: continue
            lab=libp.parse_label(wd['x'])
            if not lab: continue
            if wd['l'] > 0.32*(right-x0): continue
            labels.append((wd['t']+bd['t'],lab))
        labels.sort()
        labs=[]
        for yv,lab in labels:
            if labs and abs(yv-labs[-1][0])<20: continue
            labs.append((yv,lab))
        if not labs:
            segs.append(dict(t=bd['t'],b=bd['b'],label=None,words=cells,page=pn))
            continue
        cuts=[bd['t']]+[yv for yv,_ in labs[1:]]+[bd['b']]
        for k in range(len(labs)):
            segs.append(dict(t=max(bd['t'],cuts[k]-4),b=cuts[k+1],label=labs[k][1],words=cells,page=pn))
    return segs, im, work, (x0,right), rows

def variant_segments(year,v,hthr=0.30,normalize=False):
    c=libp.CFG[year]; p0=c['var1']+(v-1)*c['npages']
    allsegs=[]; pages={}
    for pn in range(p0,p0+c['npages']):
        segs,im,work,ext,rows=page_segments(year,pn,hthr,normalize=normalize)
        pages[pn]=dict(im=im,work=work,ext=ext,rows=rows)
        for s in segs: s['pg']=pn
        allsegs.extend(segs)
    return allsegs,pages

def build_variant(year,v,hthr=0.30,normalize=False,save=True):
    c=libp.CFG[year]; NA,NB=c['partA'],c['partB']; E=NA+NB
    segs,pages=variant_segments(year,v,hthr,normalize)
    # 1) выкинуть заголовки
    clean=[]
    for s in segs:
        txt=text_of(s['words'])
        s['text']=txt
        if s['label'] is None and HEADER.match(txt.strip()) : continue
        clean.append(s)
    segs=clean
    # 2) дедуп меток
    used={}
    for s in segs:
        lab=s['label']
        if not lab: continue
        idx=(lab[1]-1) if lab[0]=='A' else (NA+lab[1]-1)
        if not (0<=idx<E): s['label']=None; continue
        if lab in used: s['label']=None
        else: used[lab]=idx; s['idx']=idx
    # 3) раскладка: сначала по меткам
    slots=[None]*E
    for s in segs:
        if s.get('idx') is not None and s.get('label'):
            slots[s['idx']]=s
    # 4) остальные полосы — в свободные слоты по порядку
    rest=[s for s in segs if not (s.get('label') and s.get('idx') is not None)]
    nxt=0
    for s in rest:
        letters=len(re.findall(r'[А-Яа-яЁёA-Za-z]',s['text']))
        if letters<12 and s['b']-s['t']<70: continue
        while nxt<E and slots[nxt] is not None: nxt+=1
        if nxt<E: slots[nxt]=s
    # 5) границы кропа: от t до начала следующей полосы (учитывая продолжения)
    order={id(s):i for i,s in enumerate(segs)}
    d=os.path.join(SITE,'assets/physics',str(year),str(v))
    if save: os.makedirs(d,exist_ok=True)
    out=[]
    gap=0
    for i in range(E):
        part='A' if i<NA else 'B'; num=i+1 if i<NA else i-NA+1
        s=slots[i]
        img=None
        if s is not None:
            pg=s['pg']; P=pages[pg]; im=P['im']; x0,right=P['ext']
            # низ: начало следующей полосы на этой же странице
            nxts=None
            for s2 in segs:
                if s2['pg']==pg and s2['t']>s['t']+5:
                    if nxts is None or s2['t']<nxts: nxts=s2['t']
            b=(nxts-3) if nxts else s['b']
            crop=im[max(0,s['t']-3):max(0,b), x0:right]
            if crop.size>0:
                if crop.shape[1]>1000:
                    sc=1000.0/crop.shape[1]; crop=cv2.resize(crop,None,fx=sc,fy=sc,interpolation=cv2.INTER_AREA)
                fn=f'{"a" if part=="A" else "b"}{num}.jpg'
                if save: cv2.imwrite(os.path.join(d,fn),crop,[cv2.IMWRITE_JPEG_QUALITY,72])
                img=f'assets/physics/{year}/{v}/{fn}'
        else: gap+=1
        labok = (s is not None and s.get('label')==(part,num)) if s is not None else False
        out.append(dict(part=part,num=num,img=img,seg_text=s['text'] if s else '',
                        lab=s.get('label') if s else None, labok=labok,
                        pg=s['pg'] if s else None, gap=(s is None)))
    report=dict(year=year,variant=v,expected=E,found=E-gap,gaps=gap,segs=len(segs))
    return out, report, segs

if __name__=='__main__':
    y=int(sys.argv[1]); v=int(sys.argv[2])
    norm = (y==2021)
    hthr = 0.18 if norm else 0.30
    out,rep,segs=build_variant(y,v,hthr=hthr,normalize=norm,save=False)
    print(rep)
    for t in out:
        print(t['part']+str(t['num']),'gap' if t['gap'] else ('labOK' if t['labok'] else ('labBAD '+str(t['lab']))), (t['seg_text'] or '')[:60])
