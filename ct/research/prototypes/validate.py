# -*- coding: utf-8 -*-
import sys, os, json, re
sys.path.insert(0,'/tmp/phys_agent')
import numpy as np, cv2
import libp, slice2
BASE='/tmp/phys_agent'; SITE='/home/tofu/Документы/ctweb'

def crop_label(path):
    im=cv2.imread(path,0)
    if im is None: return None
    h,w=im.shape
    c=im[0:int(h*0.75), 0:int(w*0.20)]
    if c.size==0: return None
    outs=[]
    g=cv2.GaussianBlur(c,(0,0),1.2)
    for thr in (120,140,160,180):
        bw=np.where(g<thr,0,255).astype(np.uint8)
        up=cv2.resize(bw,None,fx=4,fy=4,interpolation=cv2.INTER_CUBIC)
        up=cv2.copyMakeBorder(up,20,20,20,20,cv2.BORDER_CONSTANT,value=255)
        for psm in (7,10):
            s=libp.ocr_text(up,psm=psm).strip().replace('\n','').replace(' ','')
            if s: outs.append(s)
        if len(outs)>=2 and outs[-1]==outs[-2]: break
    for s in outs:
        lab=libp.parse_label(s)
        if lab: return lab
    return None

def main(only=None):
    res={}
    for fp in sorted(os.listdir(BASE+'/slices')):
        if not fp.endswith('.json'): continue
        y,v=os.path.splitext(fp)[0].split('-'); y=int(y); v=int(v)
        if only and y not in only: continue
        d=json.load(open(BASE+'/slices/'+fp,encoding='utf-8'))
        ok=0; labs=0; bad=[]
        for t in d['tasks']:
            if not t.get('img'): continue
            p=os.path.join(SITE,t['img'])
            lab=crop_label(p)
            if lab:
                labs+=1
                if lab==(t['part'],t['num']): ok+=1
                else: bad.append((t['part']+str(t['num']),lab))
        acc=ok/max(1,labs)
        res[f'{y}-{v}']=dict(labels=labs,ok=ok,acc=round(acc,3),bad=bad[:8])
        json.dump(res,open(BASE+'/validate.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
        print(y,v,'labels',labs,'ok',ok,'acc',round(acc,2),flush=True)
    return res

if __name__=='__main__':
    main()
