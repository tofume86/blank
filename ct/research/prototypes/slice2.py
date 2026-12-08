# -*- coding: utf-8 -*-
"""Нарезка заданий как цельных картинок: полосы таблицы + OCR метки в левой ячейке."""
import sys, os, re, json
sys.path.insert(0,'/tmp/phys_agent')
import numpy as np, cv2
import libp

BASE='/tmp/phys_agent'; SITE='/home/tofu/Документы/ctweb'
MARK=re.compile(r'^[1-5lI][\)\].]$')

def label_ocr(im, t, b, l, r):
    c=im[max(0,t+2):min(im.shape[0],b-2), max(0,l):min(im.shape[1],r)]
    if c.size==0 or c.shape[0]<12 or c.shape[1]<12: return None
    outs=[]
    g=cv2.GaussianBlur(c,(0,0),1.8)
    for thr in (110,130,150,170):
        bw=np.where(g<thr,0,255).astype(np.uint8)
        up=cv2.resize(bw,None,fx=4,fy=4,interpolation=cv2.INTER_CUBIC)
        up=cv2.copyMakeBorder(up,25,25,25,25,cv2.BORDER_CONSTANT,value=255)
        for psm in (7,10):
            s=libp.ocr_text(up,psm=psm).strip().replace('\n','').replace(' ','')
            if s: outs.append(s)
        if len(outs)>=2 and outs[-1]==outs[-2]: break
    if not outs: return None
    for s in outs:
        lab=libp.parse_label(s)
        if lab: return lab
    return None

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


def template_x0(band_words, body_w):
    xs=[]
    for words in band_words:
        ws=sorted(words,key=lambda w:(w['t'],w['l']))
        for i,w in enumerate(ws):
            tt=w['x'].strip()
            m1=re.match(r'^([1-5])[\).]\s*([1-5])[;.,]?$',tt)
            if m1 and m1.group(1)==m1.group(2): xs.append(w['l']); continue
            if not MARK.match(tt): continue
            n='1' if tt[0] in 'lI' else tt[0]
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

HEADER=re.compile(r'^(ЧАСТЬ|Часть|ВАРИАНТ|Вариант|ЦЕНТРАЛИ|ЦЭ|ЦТ|Ответы|ОТВЕТЫ|Задание)')

def page_vlines(work, y0, y1):
    bw=(work<200).astype(np.uint8)
    h=work.shape[0]
    sub=bw[max(0,y0):min(h,y1),:]
    if sub.size==0: return []
    vk=cv2.getStructuringElement(cv2.MORPH_RECT,(1,max(20,int(sub.shape[0]*0.4))))
    ver=cv2.morphologyEx(sub,cv2.MORPH_OPEN,vk)
    cp=ver.astype(np.uint32).sum(0)
    idx=[x for x in range(work.shape[1]) if cp[x]>0.4*sub.shape[0]]
    out=[]
    for x in idx:
        if out and x-out[-1][-1]<=8: out[-1].append(x)
        else: out.append([x])
    return [int(np.mean(g)) for g in out]

_PAGECACHE={}
def page_data(year,pn,normalize=False):
    key=(year,pn,normalize)
    if key in _PAGECACHE: return _PAGECACHE[key]
    im=libp.page_gray(year,pn); im,_=libp.deskew_fast(im)
    work=im
    if normalize:
        bg=cv2.GaussianBlur(im,(0,0),25)
        work=np.clip(cv2.divide(im,bg,scale=255),0,255).astype(np.uint8)
    import hashlib, json as _json
    tag=hashlib.md5(work[::7,::7].tobytes()).hexdigest()[:12]
    cf=os.path.join(BASE,'ocr',f'{year}_{pn}_{tag}.json')
    if os.path.exists(cf):
        words=_json.load(open(cf,encoding='utf-8'))
    else:
        words=libp.ocr_tsv(work,psm=6)
        words=[wd for wd in words if wd['c']>=20 and wd['x'].strip()]
        os.makedirs(os.path.join(BASE,'ocr'),exist_ok=True)
        _json.dump(words,open(cf,'w',encoding='utf-8'))
    res=(im,work,words)
    _PAGECACHE[key]=res
    return res

def page_items(year,pn,hthr,normalize=False,do_label=False):
    im,work,allwords=page_data(year,pn,normalize)
    rows=libp.rows_of(work,hthr=hthr)
    if len(rows)<3: return [],im,(0,work.shape[1]),[]
    w=work.shape[1]
    x0,x1=libp.table_extent(work,rows[0],rows[-1])
    if x1-x0<0.5*w: x0,x1=int(0.02*w),int(0.98*w)
    vls=page_vlines(work, rows[0], rows[-1])
    sep=[v for v in vls if x0+10<v<x0+0.25*(x1-x0)]
    lab_l=x0+6
    lab_r=(min(sep)-6) if sep else x0+int(0.075*(x1-x0))
    bands=[]
    for i in range(len(rows)-1):
        t,b=rows[i]+2,rows[i+1]-2
        if b-t<30: continue
        words=[]
        for wd in allwords:
            if t<=wd['t']<b:
                d=dict(wd); d['l']=wd['l']-x0
                if d['l']>=-4: words.append(d)
        txt=text_of(words)
        lab=None
        if do_label:
            lab=label_ocr(work,t,b,lab_l,lab_r)
            if lab is None:
                lab=libp.parse_label(txt.split()[0]) if txt else None
        bands.append(dict(t=t,b=b,text=txt,label=lab,words=words,pg=pn))
    # граница колонки-шаблона "N) N;"
    right=x1
    tx=template_x0([bd['words'] for bd in bands], x1-x0) if bands else None
    if tx:
        right=min(x1, x0+tx-8)
    else:
        # запасной вариант: правый край, если там только "N)"/"N;"-токены
        cands=[]
        for wd in allwords:
            if wd['l']>x0+0.70*(x1-x0) and re.match(r'^[1-5][\).]?$', wd['x'].strip()):
                cands.append(wd['l']-x0)
        if len(cands)>=8:
            right=min(x1, x0+int(np.percentile(cands,5))-8)
    if right-x0 < 0.5*(x1-x0): right=x1
    for bd in bands:
        bd['x0']=x0; bd['x1']=x1; bd['right']=right
    return bands,im,(x0,right),rows

def build_variant(year,v,hthr=0.30,normalize=False,save=True,verbose=False):
    c=libp.CFG[year]; NA,NB=c['partA'],c['partB']; E=NA+NB
    p0=c['var1']+(v-1)*c['npages']
    bands=[]; pages={}
    for pn in range(p0,p0+c['npages']):
        bs,im,ext,rows=page_items(year,pn,hthr,normalize=normalize)
        pages[pn]=dict(im=im,ext=ext)
        bands.extend(bs)
    # отбросить заголовки
    items=[]
    for b in bands:
        if b['label'] is None and HEADER.match(b['text'].strip()): continue
        items.append(b)
    # дедуп меток, раскладка
    slots=[None]*E; used={}
    leftover=[]
    for b in items:
        lab=b['label']
        if lab:
            idx=(lab[1]-1) if lab[0]=='A' else (NA+lab[1]-1)
            if 0<=idx<E and lab not in used and slots[idx] is None:
                used[lab]=idx; slots[idx]=b; continue
        leftover.append(b)
    # безметочные: продолжения (начинаются с варианта ответа или мало букв) — не задания
    for b in leftover:
        nxt=0
        while nxt<E and slots[nxt] is not None: nxt+=1
        letters=len(re.findall(r'[А-Яа-яЁёA-Za-z]',b['text']))
        is_cont = bool(re.match(r'^\s*[1-5]\s*[)\].]', b['text'] or '')) or letters<15
        if is_cont: continue
        if nxt<E: slots[nxt]=b
    # кропы: от верха полосы до верха следующей полосы на странице (включая продолжения)
    d=os.path.join(SITE,'assets/physics',str(year),str(v))
    if save: os.makedirs(d,exist_ok=True)
    out=[]; gap=0
    for i in range(E):
        part='A' if i<NA else 'B'; num=i+1 if i<NA else i-NA+1
        b=slots[i]; img=None
        if b is None:
            gap+=1
            out.append(dict(part=part,num=num,img=None,seg_text='',lab=None,labok=False,pg=None,gap=True)); continue
        P=pages[b['pg']]; im=P['im']; x0,x1=P['ext']
        nxt=None
        for b2 in items:
            if b2['pg']==b['pg'] and b2['t']>b['t']+5:
                if nxt is None or b2['t']<nxt: nxt=b2['t']
        y1=(nxt-3) if nxt else b['b']
        crop=im[max(0,b['t']-3):max(0,y1), x0:x1]
        if crop.size>0:
            if crop.shape[1]>1000:
                sc=1000.0/crop.shape[1]; crop=cv2.resize(crop,None,fx=sc,fy=sc,interpolation=cv2.INTER_AREA)
            fn=f'{"a" if part=="A" else "b"}{num}.jpg'
            if save: cv2.imwrite(os.path.join(d,fn),crop,[cv2.IMWRITE_JPEG_QUALITY,72])
            img=f'assets/physics/{year}/{v}/{fn}'
        labok=(b['label']==(part,num))
        out.append(dict(part=part,num=num,img=img,seg_text=b['text'],lab=b['label'],labok=labok,pg=b['pg'],gap=False))
    rep=dict(year=year,variant=v,expected=E,gaps=gap,bands=len(bands),items=len(items))
    return out,rep,slots

if __name__=='__main__':
    y=int(sys.argv[1]); v=int(sys.argv[2]); save = (len(sys.argv)>3 and sys.argv[3]=='save')
    norm=(y==2021); hthr=0.20 if norm else 0.30
    out,rep,slots=build_variant(y,v,hthr=hthr,normalize=norm,save=save)
    print(rep)
    for t in out:
        print(t['part']+str(t['num']),'GAP' if t['gap'] else ('OK ' if t['labok'] else ('lab='+str(t['lab']))), (t['seg_text'] or '')[:70])
