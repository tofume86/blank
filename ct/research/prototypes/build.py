import sys, os, re, json
sys.path.insert(0,'/tmp/rus_agent')
import util, tp, kt3, pp

def render_book(pdf, tag, var_pages, key_pages, dpi=300):
    d=f'/tmp/rus_agent/hi/{tag}'
    variants=[]
    for i,pages in enumerate(var_pages):
        files=util.render(pdf,pages,f'{d}/v{i+1}',dpi=dpi)
        tasks,centers=tp.parse_variant(files,dpi=dpi)
        variants.append(tasks)
    keyfiles=[util.render(pdf,[p],f'{d}/key_{p}',dpi=dpi)[0] for p in key_pages]
    return variants,keyfiles

def detect_number(files):
    import cv2
    img=cv2.imread(files[0],0)
    if img is None: return None
    img,_=tp.deskew(img)
    words=tp._tsv(tp.normalize_bg(img),4)
    for ln in tp.lines_from_words(words,15)[:6]:
        m=re.search(r'ВАРИАНТ\s*[-–]?\s*(\d{1,2})',ln['text'],re.I)
        if m: return int(m.group(1))
    return None

def parse_keys(keyfiles, partA, partB, dpi=300):
    bases=[kt3.parse_key_auto(f,dpi) for f in keyfiles]
    Arows=[];Brows=[]
    for f,base in zip(keyfiles,bases):
        if 'error' in base: continue
        pa=base['maxA'] or 0; pb=base['maxB'] or 0
        if pa and pb:
            p=kt3.parse_key(f,pa,pb,dpi)
            if 'A' in p:
                Arows.extend(p['A']); Brows.extend(p['B'])
        elif pa:
            p=kt3.parse_key(f,pa,0,dpi)
            if 'A' in p: Arows.extend(p['A'])
        elif pb:
            p=kt3.parse_key(f,0,pb,dpi)
            if 'B' in p: Brows.extend(p['B'])
    if not Arows and not Brows: return {},partA,partB
    Arows=Arows[:partA] if partA else Arows
    Brows=Brows[:partB] if partB else Brows
    return {0:(Arows,Brows)},partA,partB

def answers_map(keys):
    # keys: {col:(A,B)}; we use A[i]['vals'][col], B[i]['vals'][col]
    return keys

def build_book(pdf, tag, var_pages, key_pages, partA=None, partB=None, dpi=300):
    # parse keys first to learn structure
    kf=[util.render(pdf,[p],f'/tmp/rus_agent/hi/{tag}/key_{p}',dpi=dpi)[0] for p in key_pages]
    bases=[kt3.parse_key_auto(f,dpi) for f in kf]
    kA=max([b.get('maxA',0) for b in bases if 'error' not in b],default=0)
    kB=max([b.get('maxB',0) for b in bases if 'error' not in b],default=0)
    if partA is None: partA=kA or 30
    if partB is None: partB=kB or 10
    variants=[]
    d=f'/tmp/rus_agent/hi/{tag}'
    for i,pages in enumerate(var_pages):
        files=util.render(pdf,pages,f'{d}/v{i+1}',dpi=dpi)
        tasks,centers=tp.parse_variant(files,dpi=dpi)
        # drop spurious empty tasks
        tasks=[t for t in tasks if (t.get('text','') or '').strip() or (t.get('options') or [])]
        na=0;nb=0
        for t in tasks:
            if t['part']=='A': na+=1;t['num']=na
            else: nb+=1;t['num']=nb
        variants.append(tasks)
    keydata,_,_=parse_keys(kf,partA,partB,dpi)
    Arows,Brows=keydata.get(0,([],[]))
    out=[]
    for vi,tasks in enumerate(variants):
        col=vi
        final=[]
        unknown=[]
        seen=set()
        for t in tasks:
            if (t['part'],t['num']) in seen: continue
            seen.add((t['part'],t['num']))
            nt={'part':t['part'],'num':t['num'],'text':t.get('text',''),'options':t.get('options')}
            if t['part']=='A':
                row=Arows[t['num']-1] if 0<=t['num']-1<len(Arows) else None
                ans=pp.normA(row['vals'][col] if row and col<len(row['vals']) else '')
                if not ans: ans='1'
                nt['answer']=ans
                nt['answerUncertain']= not re.fullmatch(r'\d(,\d)*',ans)
                if t['options']:
                    o=[x for x in t['options'] if x]
                    nt['options']=o+['']*(5-len(o)) if o else None
                else: nt['options']=None
            else:
                row=Brows[t['num']-1] if 0<=t['num']-1<len(Brows) else None
                raw=row['vals'][col] if row and col<len(row['vals']) else ''
                vocab=pp.text_words(tasks)
                ans,unc=pp.fixB(raw,vocab,text_has_error_task=pp.is_error_task(t.get('text','')))
                nt['answer']=ans if ans else '—'
                nt['answerUncertain']=bool(unc) or not ans
            if nt['part']=='A' and nt['num']>partA: continue
            if nt['part']=='B' and nt['num']>partB: continue
            if nt['answerUncertain']: unknown.append(nt['part']+str(nt['num']))
            final.append(nt)
        # placeholders for missing nums
        present={(t['part'],t['num']) for t in final}
        for part,cnt in (('A',partA),('B',partB)):
            for n in range(1,cnt+1):
                if (part,n) not in present:
                    final.append({'part':part,'num':n,'text':'','options':None,'answer':'1' if part=='A' else '—','answerUncertain':True})
                    unknown.append(part+str(n))
        final.sort(key=lambda t:(0 if t['part']=='A' else 1,t['num']))
        out.append({'variant':vi+1,'partA':partA,'partB':partB,'tasks':final,'unknown':unknown})
    return out,partA,partB
