import re, subprocess

def normA(s):
    digs=sorted(set(int(c) for c in (s or '') if c in '123456'))
    return ','.join(str(d) for d in digs) if digs else ''

def normB(s):
    if not s: return ''
    s=s.replace('\u00ad','')
    s=re.sub(r'\s+',' ',s).strip()
    junk="|-_—–.,;:\"'«»„“’‘` "
    s=s.strip(junk)
    s=s.replace(' /','/').replace('/ ','/')
    s=re.sub(r'\s*/\s*','/',s)
    s=re.sub(r'\s+[а-я]$','',s)
    if re.fullmatch(r'[\d\s,.;:]+',s):
        d=sorted(set(int(c) for c in s if c in '123456'))
        if d: return ','.join(str(x) for x in d)
    if not is_comboish(s):
        s=s.lower()
    return s.strip()

def lev(a,b):
    if a==b: return 0
    la,lb=len(a),len(b)
    if abs(la-lb)>2: return 99
    prev=list(range(lb+1))
    for i in range(1,la+1):
        cur=[i]+[0]*lb
        for j in range(1,lb+1):
            cur[j]=min(prev[j]+1,cur[j-1]+1,prev[j-1]+(a[i-1]!=b[j-1]))
        prev=cur
    return prev[lb]

def text_words(tasks):
    ws=set()
    for t in tasks:
        txt=(t.get('text') or '')+' '+(' '.join(t['options']) if t.get('options') else '')
        for w in re.findall(r'[А-Яа-яЁё\-]+',txt):
            w=w.lower().replace('ё','е')
            if len(w)>=3: ws.add(w)
    return ws

_hun={}
def hun(word):
    w=word.lower().replace('ё','е')
    if w in _hun: return _hun[w]
    try:
        p=subprocess.run(['hunspell','-d','ru_RU','-a','-i','utf-8'],input=word+'\n',capture_output=True,text=True,timeout=10)
        res=(False,None)
        for line in p.stdout.splitlines():
            line=line.strip()
            if not line or line.startswith('@'): continue
            if line[0] in '*+-': res=(True,None)
            elif line.startswith('&'):
                sugg=line.split(':',1)[1].strip().split(', ')[0] if ':' in line else None
                res=(False,sugg)
            else: res=(False,None)
            break
        _hun[w]=res; return res
    except Exception:
        _hun[w]=(False,None); return (False,None)

def is_comboish(s):
    letters=sum(1 for c in s if c in 'АБВГ')
    digs=sum(1 for c in s if c in '123456')
    return letters>=2 and digs>=2 and len(s)>=4

def fixB(ans, vocab, text_has_error_task=False):
    if not ans: return ans,True
    ans=normB(ans)
    if not ans: return ans,True
    if re.fullmatch(r'([АБВГ][1-6]){4}',ans): return ans,False
    if is_comboish(ans): return ans,True
    if re.fullmatch(r'\d(,\d)*',ans): return ans,False
    if '/' in ans:
        parts=[x for x in ans.split('/') if x]
        good=[]
        for p in parts:
            ok,_=hun(p)
            if ok: good.append(p)
        if len(good)==1: return good[0],False
        if len(good)>=2 and len(good)<len(parts): return '/'.join(good),False
        if len(good)>=2: return ans,False
    low=ans.lower().replace('ё','е')
    best=None;bd=99
    for w in vocab:
        d=lev(low,w)
        if d<bd: bd=d;best=w
    if best and bd==1 and abs(len(best)-len(low))<=1 and not text_has_error_task:
        return best,False
    ok,corr=hun(ans)
    if ok: return ans,False
    if corr and lev(low,corr.lower().replace('ё','е'))<=1:
        return corr,True
    return ans,True

def is_error_task(text):
    return bool(re.search(r'орфографическ\w* ошибк|с ошибкой|нарушены',text or '',re.I))
