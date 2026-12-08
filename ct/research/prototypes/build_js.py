# -*- coding: utf-8 -*-
import sys, os, json, re
sys.path.insert(0,'/tmp/phys_agent')
import libp
BASE='/tmp/phys_agent'; SITE='/home/tofu/Документы/ctweb'
OUT=os.path.join(SITE,'assets/js/physics-data.js')

def year_type(y): return 'ЦЭ' if y>=2023 else 'ЦТ'

def main():
    ansall={}
    for f in os.listdir(BASE+'/ansjson'):
        y=int(re.search(r'(\d{4})',f).group(1))
        ansall[y]=json.load(open(BASE+'/ansjson/'+f,encoding='utf-8'))
    val={}
    vf=BASE+'/validate.json'
    if os.path.exists(vf):
        try: val=json.load(open(vf,encoding='utf-8'))
        except: val={}
    variants=[]
    for y in range(2010,2027):
        c=libp.CFG[y]
        for v in (1,2,3):
            fp=f'{BASE}/slices/{y}-{v}.json'
            if not os.path.exists(fp): 
                print('MISS',y,v); continue
            d=json.load(open(fp,encoding='utf-8'))
            recs=d['tasks']
            unknown=set()
            # качество выравнивания по меткам
            vinfo=val.get(f'{y}-{v}',{})
            acc=vinfo.get('acc')
            lowconf = (acc is not None and acc<0.6) or (vinfo.get('labels',0)>=8 and acc is not None and acc<0.75)
            tasks=[]
            for r in recs:
                part=r['part']; num=r['num']
                key=f'{part}{num}'
                a=ansall.get(y,{}).get(key,{})
                av=a.get(str(v)) if isinstance(a,dict) else None
                img=r.get('img')
                if img and not os.path.exists(os.path.join(SITE,img)): img=None
                unc=False
                if not av: unc=True; unknown.add(key)
                if not img: unc=True; unknown.add(key)
                ans=av if av else ('1' if part=='A' else '')
                if part=='A':
                    digs=re.findall(r'[1-5]',ans or '')
                    ans=''.join(sorted(set(digs))) or '1'
                # метка на картинке не совпала с номером
                lab=r.get('lab')
                if lab is None:
                    lab=vinfo.get('bad') and None
                # из валидатора: список bad-пар
                tasks.append(dict(part=part,num=num,img=img,text='',options=None,
                                  answer=ans,answerUncertain=False))
            # проставить сомнительность по валидатору
            badmap={tuple([b[0][0], int(re.sub(r'\D','',b[0][1:]))]) for b in (vinfo.get('bad') or [])}
            for t in tasks:
                if (t['part'],t['num']) in badmap:
                    t['answerUncertain']=True; unknown.add(t['part']+str(t['num']))
                if lowconf:
                    t['answerUncertain']=True; unknown.add(t['part']+str(t['num']))
                if not t['img']: t['answerUncertain']=True
            variants.append(dict(id=f'physics-{y}-{v}',subject='physics',year=y,type=year_type(y),
                                 variant=v,partA=c['partA'],partB=c['partB'],
                                 title=f'Физика. {year_type(y)} {y}. Вариант {v}',
                                 unknown=sorted(unknown),tasks=tasks))
    # запись
    lines=["/* Задания по физике (ЦТ/ЦЭ 2010–2026) — цельные фрагменты заданий картинками.",
           "   Источник: официальные сборники РИКЗ. Формат: part, num, img, text='', options=null, answer, answerUncertain. */",
           "'use strict';","","const PHYSICS_VARIANTS = ["]
    for vi,vv in enumerate(variants):
        lines.append(' {')
        for k in ('id','subject','year','type','variant','partA','partB','title'):
            val2=vv[k]
            if isinstance(val2,int): lines.append(f'  "{k}": {val2},')
            else: lines.append(f'  "{k}": {json.dumps(val2,ensure_ascii=False)},')
        lines.append('  "unknown": '+json.dumps(vv['unknown'],ensure_ascii=False)+',')
        lines.append('  "tasks": [')
        for ti,t in enumerate(vv['tasks']):
            parts=[f'"part": {json.dumps(t["part"])}', f'"num": {t["num"]}',
                   f'"img": {json.dumps(t["img"],ensure_ascii=False) if t["img"] else "null"}',
                   '"text": ""', '"options": null',
                   f'"answer": {json.dumps(t["answer"],ensure_ascii=False)}',
                   f'"answerUncertain": {"true" if t["answerUncertain"] else "false"}']
            lines.append('   {'+', '.join(parts)+'}'+(',' if ti<len(vv['tasks'])-1 else ''))
        lines.append('  ]')
        lines.append(' }'+(',' if vi<len(variants)-1 else ''))
    lines.append('];')
    open(OUT,'w',encoding='utf-8').write('\n'.join(lines)+'\n')
    print('written',OUT,'variants',len(variants),'tasks',sum(len(v['tasks']) for v in variants))
    print('uncertain', sum(1 for v in variants for t in v['tasks'] if t['answerUncertain']))

if __name__=='__main__':
    main()
