import cv2, numpy as np, subprocess, os, tempfile, re, csv, io

def deskew(img, max_angle=1.5, step=0.1):
    h,w=img.shape
    small=cv2.resize(img,None,fx=0.4,fy=0.4,interpolation=cv2.INTER_AREA)
    _,bw=cv2.threshold(small,0,255,cv2.THRESH_BINARY_INV+cv2.THRESH_OTSU)
    best=0;bestscore=-1
    for a in np.arange(-max_angle,max_angle+1e-6,step):
        M=cv2.getRotationMatrix2D((bw.shape[1]/2,bw.shape[0]/2),a,1.0)
        rot=cv2.warpAffine(bw,M,(bw.shape[1],bw.shape[0]),flags=cv2.INTER_NEAREST)
        proj=rot.sum(axis=1,dtype=np.float64)
        s=(proj**2).sum()
        if s>bestscore: bestscore=s;best=a
    if abs(best)>1e-6:
        M=cv2.getRotationMatrix2D((w/2,h/2),best,1.0)
        img=cv2.warpAffine(img,M,(w,h),flags=cv2.INTER_LINEAR,borderValue=255)
    return img,best

def normalize_bg(img):
    bg=cv2.medianBlur(img,71).astype(np.float32)+1.0
    return np.clip(img.astype(np.float32)/bg*200.0,0,255).astype(np.uint8)

def _tsv(img,psm=4,extra=None):
    with tempfile.NamedTemporaryFile(suffix='.png',delete=False) as f:
        cv2.imwrite(f.name,img); name=f.name
    cmd=['tesseract',name,'stdout','-l','rus','--psm',str(psm),'tsv']
    if extra: cmd+=extra
    r=subprocess.run(cmd,capture_output=True,text=True)
    os.unlink(name)
    words=[]
    for line in r.stdout.splitlines():
        parts=line.split('\t')
        if len(parts)<12: continue
        try:
            conf=float(parts[10]); x=int(parts[6]); y=int(parts[7]); w=int(parts[8]); h=int(parts[9])
        except Exception: continue
        if conf<0: continue
        t='\t'.join(parts[11:]).strip()
        if not t: continue
        words.append({'t':t,'x':x,'y':y,'w':w,'h':h,'c':conf})
    return words

def lines_from_words(words, ytol=13):
    if not words: return []
    ws=sorted(words,key=lambda q:(q['y']+q['h']/2,q['x']))
    groups=[];cur=[ws[0]]
    for w in ws[1:]:
        cy=np.mean([q['y']+q['h']/2 for q in cur])
        if abs((w['y']+w['h']/2)-cy)<=ytol: cur.append(w)
        else: groups.append(cur);cur=[w]
    groups.append(cur)
    out=[]
    for g in groups:
        g=sorted(g,key=lambda q:q['x'])
        out.append({'y':min(w['y'] for w in g),'b':max(w['y']+w['h'] for w in g),
                    'x':min(w['x'] for w in g),'r':max(w['x']+w['w'] for w in g),
                    'words':g,'text':' '.join(w['t'] for w in g)})
    return out

DIGMAP={'0':'0','О':'0','о':'0','O':'0','1':'1','I':'1','l':'1','|':'1','!':'1','Т':'1','т':'1','Л':'1','л':'1',
 'Д':'4','д':'4','$':'3','S':'5','s':'5','У':'4','у':'4','Ч':'4','ч':'4',
 '2':'2','З':'3','з':'3','3':'3','4':'4','5':'5','6':'6','б':'6','Б':'6','7':'7','8':'8','9':'9',
 'Э':'9','э':'9','В':'8','в':'8'}
HELPERS=('Пишется','Пишутся','Буква','Двойные','Укажите','Установите','Через','Раздельно','Слитно','Тире','Запятая',
 'Двоеточие','Определите','Найдите','Прочитайте','Верными','Речевые','Синтаксические','Какие','В каких','Слово',
 'Просклоняйте','Образуйте','Запишите','В приведённых','Раскройте','Поставьте','Выпишите','Отметьте','В каком')


def label_candidate(text):
    parts=text.split()
    if not parts: return None
    tok=parts[0].lstrip('\'"`«„“’([{').strip()
    if not tok: return None
    m=re.match(r'^([АВABaв8])(.*)$',tok)
    if not m: return None
    c=m.group(1).upper()
    if c in ('A','А'): part='A'
    elif c in ('B','8','В'): part='B'
    else: return None
    rest=m.group(2)
    rest=rest.rstrip('»').strip()
    if not rest: return None
    if len(rest)>1 and rest[0] in 'ВвBb' and any(ch.isdigit() or ch in DIGMAP for ch in rest[1:]):
        rest=rest[1:]
    digits=''
    for ch in rest:
        if ch.isdigit(): digits+=ch
        elif ch in DIGMAP: digits+=DIGMAP[ch]
        elif ch in '.,);:»«\u2014-': continue
        else: return None
    if not digits: return None
    mm=re.match(r'\d{1,2}',digits)
    if not mm: return None
    num=int(mm.group())
    if num<1 or num>60: return None
    return part,num

def header_candidate(text):
    parts=text.split()
    if not parts: return None
    tok=parts[0].lstrip('\'"`«„“’([{').strip()
    if not tok: return None
    m=re.match(r'^([АВABaв8])(.*)$',tok)
    if not m: return None
    c=m.group(1).upper()
    if c in ('A','А'): part='A'
    elif c in ('B','8','В'): part='B'
    else: return None
    rest=m.group(2).rstrip('»').strip()
    hadpunct=bool(re.search(r'[.,);:]',tok))
    consumed=1
    if rest=='' and len(parts)>1:
        nxt=parts[1]
        if re.match(r'^\d',nxt):
            rest=nxt.rstrip('»');consumed=2;hadpunct=bool(re.search(r'[.,);:]',nxt))
    if not rest: return None
    if len(rest)>1 and rest[0] in 'ВвBb' and (any(ch.isdigit() for ch in rest[1:]) or any(ch in DIGMAP for ch in rest[1:])):
        rest=rest[1:]
    digits=''; ok=True
    for ch in rest:
        if ch.isdigit(): digits+=ch
        elif ch in DIGMAP: digits+=DIGMAP[ch]
        elif ch in '.,);:»«\u2014-': continue
        else: ok=False;break
    if not ok or not digits: return None
    mm=re.match(r'\d{1,2}',digits)
    if not mm: return None
    num=int(mm.group())
    if num<1 or num>60: return None
    if len(tok)>6: return None
    if tok[0].islower() and len(tok)>4: return None
    if not hadpunct and num>0: return None
    return part,num,consumed

MARK=re.compile(r'^(\d{1,2})[).]\s*(.*)$')
NOISE=re.compile(r'^(Wondershare|PDFelement|Аверсэв|Минск|Сборник тестов)')
HDRTXT=re.compile(r'^(ВАРИАНТ(\s*\d+)?|Вариант(\s*\d+)?|Часть\s*[АВ]?|ЧАСТЬ\s*[АВ]?|Ответы|ОТВЕТЫ|РУССКИЙ ЯЗЫК|Русский язык|ЦЭ/?ЦТ|ЦЭЦТ|ЦТ|Цэцт|Цэ)$')
KEEPHDR=re.compile(r'Текст\s+к\s+заданиям',re.I)
PAGENUM=re.compile(r'^\d{1,3}$')

def clean(s):
    s=re.sub(r'\s+',' ',s).strip()
    s=re.sub(r'^[\|\-—–_.,;:]+','',s).strip()
    s=re.sub(r'[\|_—–]+$','',s).strip()
    s=re.sub(r'\s+([,.;:!?])',r'\1',s)
    s=re.sub(r'([«„(])\s+',r'\1',s)
    s=re.sub(r'\s+([»“)])',r'\1',s)
    return s

def join_lines(ls):
    out=''
    for ln in ls:
        ln=ln.strip()
        if not ln: continue
        if not out: out=ln; continue
        if out.endswith('-') and len(out)>1 and ln[0].islower(): out=out[:-1]+ln
        else: out+=' '+ln
    return clean(out)

def marker_of(word):
    w=word.replace('З','3').replace('з','3').replace('Э','3')
    m=re.fullmatch(r'([1-9])[).]',w)
    if m: return int(m.group(1)),''
    m=re.match(r'([1-9])[).](.+)',w)
    if m: return int(m.group(1)),m.group(2)
    return None

def _filter(lines,shape):
    H,W=shape; out=[]
    for ln in lines:
        n=len(ln['words']); t=ln['text']
        if NOISE.match(t): continue
        if ln['y']<0.05*H and n<5: continue
        if ln['y']>0.96*H and n<5: continue
        if PAGENUM.match(t): continue
        if HDRTXT.match(t): continue
        if ln['x']>0.85*W and n<4: continue
        ln['H']=H; ln['W']=W
        out.append(ln)
    return out

def option_centers(all_lines):
    xs=[]
    for ln in all_lines:
        if not ln['words']: continue
        if marker_of(ln['words'][0]['t']) is None: continue
        for w in ln['words']:
            if marker_of(w['t']) is not None: xs.append(w['x'])
    if not xs: return []
    xs=sorted(xs); cl=[]
    for x in xs:
        if cl and x-cl[-1][-1]<150: cl[-1].append(x)
        else: cl.append([x])
    return sorted(int(np.median(c)) for c in cl)

def col_of(x,centers):
    if not centers: return 0
    ci=0
    for c in centers[1:]:
        if x>=c-40: ci+=1
    return ci

def parse_variant(paths, dpi=300, ytol=None):
    all_lines=[]
    for pi,path in enumerate(paths):
        img=cv2.imread(path,0)
        if img is None: continue
        img=deskew(img)[0]
        if ytol is None: ytol=int(13*dpi/300)
        img2=normalize_bg(img)
        words=_tsv(img2,4)
        ls=_filter(lines_from_words(words,ytol),img.shape)
        for ln in ls: ln['page']=pi
        all_lines.extend(ls)
    centers=option_centers(all_lines)
    tasks=[];cur=None;in_opts=False;curcol={};pending=None;section='A'
    ah=header_candidate
    for ln in all_lines:
        H,W=ln['H'],ln['W']; t=ln['text']; ws=ln['words']
        if KEEPHDR.search(t):
            pending=[];cur=None;in_opts=False;continue
        if re.match(r'^Часть\s*[ВB]',t): section='B'; continue
        if re.match(r'^Часть\s*[АA]',t): section='A'; continue
        hc=ah(t)
        if hc is None and len(ws)>0 and ln['x']<0.13*W:
            first=ws[0]['t']; resttxt=' '.join(w['t'] for w in ws[1:])
            if len(first)<=5 and resttxt and resttxt[:1].isupper() and any(resttxt.startswith(h) for h in HELPERS):
                hc=(section,0,1)
        if hc is not None and len(ws)>0:
            part,num,consumed=hc
            rest=clean(' '.join(w['t'] for w in ws[consumed:]))
            cur={'part':part,'num':num,'text_lines':[],'options':([] if part=='A' else None),'reading':'','mx':[],'in_opts':False,'ocrnum':num}
            if rest: cur['text_lines'].append(rest)
            in_opts=False;curcol={}
            tasks.append(cur)
            if pending is not None:
                cur['reading']=join_lines(pending);pending=None
            continue
        if pending is not None:
            pending.append(t);continue
        if cur is None: continue
        # recovery: header in middle of line
        split=None
        for wi,w in enumerate(ws):
            if wi==0: continue
            h2=ah(w['t'])
            if h2 and w['x']<0.26*W and h2[1]<=60: split=wi;break
        if split is not None:
            pref=clean(' '.join(w['t'] for w in ws[:split]))
            if pref:
                if cur['part']=='A' and in_opts and cur['options']:
                    last=max(curcol.values()) if curcol else None
                    if last is not None: cur['options'][last]=(cur['options'][last]+' '+pref).strip()
                    else: cur['text_lines'].append(pref)
                else: cur['text_lines'].append(pref)
            part,num,consumed=ah(ws[split]['t'])
            rest=clean(' '.join(w['t'] for w in ws[split+consumed:]))
            cur={'part':part,'num':num,'text_lines':([rest] if rest else []),'options':([] if part=='A' else None),'reading':'','mx':[],'in_opts':False,'ocrnum':num}
            in_opts=False;curcol={}
            tasks.append(cur)
            continue
        # segments by markers
        segs=[];curseg=None
        for w in ws:
            mk=marker_of(w['t'])
            if mk and cur['part']=='A' and (in_opts or (curseg is None and w is ws[0])):
                cur['mx'].append(w['x'])
                numop,rest=mk
                if 1<=numop<=9:
                    curseg={'num':numop,'words':([rest] if rest else []),'x':w['x']}
                    segs.append(curseg);in_opts=True
                    continue
            if curseg is None:
                curseg={'num':None,'words':[],'x':w['x']}
                segs.append(curseg)
            curseg['words'].append(w['t'])
        for seg in segs:
            if seg['num'] is not None:
                txt=clean(' '.join(seg['words']))
                while len(cur['options'])<seg['num']: cur['options'].append('')
                cur['options'][seg['num']-1]=(cur['options'][seg['num']-1]+' '+txt).strip()
                curcol[col_of(seg['x'],centers)]=seg['num']-1
            else:
                multi = (max(cur['mx'])-min(cur['mx'])>500) if len(cur['mx'])>1 else False
                if in_opts and cur['part']=='A' and multi:
                    groups=[];g=[]
                    for w in ws:
                        if w['t'] not in seg['words']: continue
                        if g and w['x']-g[-1]['x']>250: groups.append(g);g=[]
                        g.append(w)
                    if g: groups.append(g)
                    for gr in groups:
                        c=col_of(gr[0]['x'],centers)
                        if c in curcol and gr:
                            cur['options'][curcol[c]]=(cur['options'][curcol[c]]+' '+clean(' '.join(q['t'] for q in gr))).strip()
                        else:
                            cur['text_lines'].append(clean(' '.join(seg['words'])))
                elif in_opts and cur['part']=='A' and curcol:
                    last=max(curcol.values())
                    cur['options'][last]=(cur['options'][last]+' '+clean(' '.join(seg['words']))).strip()
                else:
                    groups=[];g=[]
                    for w in ws:
                        if w['t'] not in seg['words']: continue
                        if g and w['x']-g[-1]['x']>250: groups.append(g);g=[]
                        g.append(w)
                    if g: groups.append(g)
                    for gr in groups: cur['text_lines'].append(' '.join(q['t'] for q in gr))
    na=0;nb=0
    for cur in tasks:
        tl=[x for x in cur['text_lines'] if not re.fullmatch(r'\s*(Часть|ЧАСТЬ)\s*[АВ]?\s*',x)]
        cur['text_lines']=tl
        cur['text']=join_lines(tl)
        if cur.get('reading'): cur['text']=cur['reading']+' '+cur['text']
        if cur['part']=='A':
            na+=1;cur['num']=na
            if cur['options'] is not None:
                opts=[clean(o) for o in cur['options'] if o.strip()]
                cur['options']=opts if opts else None
        else:
            nb+=1;cur['num']=nb
    return tasks,centers
