# -*- coding: utf-8 -*-
import sys, re
sys.path.insert(0,'/tmp/phys_agent')
import numpy as np, cv2
import libp

def lab_ocr(im,t,b,l,r):
    c=im[max(0,t+2):min(im.shape[0],b-2), max(0,l):min(im.shape[1],r)]
    if c.size==0 or c.shape[0]<12 or c.shape[1]<12: return None
    outs=[]
    g=cv2.GaussianBlur(c,(0,0),1.6)
    for thr in (100,115,130,145,160):
        bw=np.where(g<thr,0,255).astype(np.uint8)
        up=cv2.resize(bw,None,fx=4,fy=4,interpolation=cv2.INTER_CUBIC)
        up=cv2.copyMakeBorder(up,20,20,20,20,cv2.BORDER_CONSTANT,value=255)
        for psm in (7,10,6):
            s=libp.ocr_text(up,psm=psm).strip().replace('\n','').replace(' ','')
            if s: outs.append(s)
        if len(outs)>=2 and outs[-1]==outs[-2]: break
    if not outs: return None
    for s in outs:
        lab=libp.parse_label(s)
        if lab: return lab
    return None
