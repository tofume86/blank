# -*- coding: utf-8 -*-
import sys, os, json, re
sys.path.insert(0,'/tmp/phys_agent')
import numpy as np, cv2
import libp, slice2
BASE='/tmp/phys_agent'; SITE='/home/tofu/Документы/ctweb'

def lab_ocr(im,t,b,l,r):
    c=im[max(0,t+2):min(im.shape[0],b-2), max(0,l):min(im.shape[1],r)]
    if c.size==0 or c.shape[0]<12 or c.shape[1]<12: return None
    outs=[]
    g=cv2.GaussianBlur(c,(0,0),1.8)
    for thr in (110,130,150,170,190):
        bw=np.where(g<thr,0,255).astype(np.uint8)
        up=cv2.resize(bw,None,fx=4,fy=4,interpolation=cv2.INTER_CUBIC)
        up=cv2.copyMakeBorder(up,25,25,25,25,cv2.BORDER_CONSTANT,value=255)
        for psm in (7,10):
            s=libp.ocr_text(up,psm=psm).strip().replace('\n','').replace(' ','')
            if s: outs.append(s)
        if len(outs)>=2 and outs[-1]==outs[-2]: break
    for s in outs:
        lab=libp.parse_label(s)
        if lab: return lab
    return None

def main():
    res={}
    files=sorted(os.listdir(BASE+'/slices'))
    for fp in files:
        if not fp.endswith('.json'): continue
        y,v=os.path.splitext(fp)[0].split('-'); y=int(y); v=int(v)
        d=json.load(open(BASE+'/slices/'+fp,encoding='utf-8'))
        ok=0; labs=0; bad=[]; nogeo=0; alllabels={}
        cache={}
        for t in d['tasks']:
            pg=t.get('pg'); tt=t.get('t'); bb=t.get('b')
            x0=t.get('x0'); x1=t.get('x1')
            if pg is None or tt is None or x0 is None: nogeo+=1; continue
            if pg not in cache:
                cache[pg]=slice2.page_data(y,pg,(y==2021))
            im,work,words=cache[pg]
            l=x0+4; r=x0+int(0.09*max(1,x1-x0))
            lab=lab_ocr(work,tt,bb,l,r)
            alllabels[t['part']+str(t['num'])]=list(lab) if lab else None
            if lab:
                labs+=1
                if lab==(t['part'],t['num']): ok+=1
                else: bad.append((t['part']+str(t['num']),list(lab)))
        acc=round(ok/max(1,labs),3)
        res[f'{y}-{v}']=dict(labels=labs,ok=ok,acc=acc,bad=bad[:10],nogeo=nogeo,all=alllabels)
        json.dump(res,open(BASE+'/validate.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
        print(y,v,'labels',labs,'ok',ok,'acc',acc,'bad',bad[:4],flush=True)
    return res

if __name__=='__main__':
    main()
