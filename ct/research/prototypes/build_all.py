import sys, os, json
sys.path.insert(0,'/tmp/rus_agent')
import build as B
import pp

CFG={
 2010:[('ЦТ','/tmp/rus_agent/pdf/ct2010.pdf',[[1,2,3,4],[5,6,7,8],[9,10,11,12]],[41],3)],
 2011:[('ЦТ','/tmp/rus_agent/pdf/ct2011.pdf',[[1,2,3,4,5],[6,7,8,9,10],[11,12,13,14,15]],[51],3)],
 2012:[('ЦТ','/tmp/rus_agent/pdf/ct2012.pdf',[[2,3,4,5,6],[7,8,9,10,11],[12,13,14,15,16]],[52],3)],
 2013:[('ЦТ','/tmp/rus_agent/pdf/ct2013.pdf',[[1,2,3,4],[5,6,7,8],[9,10,11,12]],[41],3)],
 2014:[('ЦТ','/tmp/rus_agent/pdf/ct2014.pdf',[[2,3,4,5,6],[7,8,9,10,11],[12,13,14,15,16]],[52],3)],
 2015:[('ЦТ','/tmp/rus_agent/pdf/ct2015.pdf',[[3,4,5,6],[7,8,9,10],[11,12,13,14]],[43],3)],
 2016:[('ЦТ','/tmp/rus_agent/pdf/ct2016.pdf',[[2,3,4,5],[6,7,8,9],[10,11,12,13]],[42],3)],
 2017:[('ЦТ','/tmp/rus_agent/pdf/ct2017.pdf',[[1,2,3,4],[5,6,7,8],[9,10,11,12]],[41],3)],
 2018:[('ЦТ','/tmp/rus_agent/pdf/ct2018.pdf',[[2,3,4,5,6],[7,8,9,10,11],[12,13,14,15,16]],[52],3)],
 2019:[('ЦТ','/tmp/rus_agent/pdf/ct2019.pdf',[[2,3,4,5],[6,7,8,9],[10,11,12,13]],[42],3)],
 2020:[('ЦТ','/tmp/rus_agent/pdf/ct2020b.pdf',[[1,2,3,4,5],[6,7,8,9,10],[11,12,13,14,15]],[51],3)],
 2021:[('ЦТ','/tmp/rus_agent/pdf/ct2021.pdf',[[1,2,3,4],[5,6,7,8],[9,10,11,12]],[37],3)],
 2022:[('ЦТ','/tmp/rus_agent/pdf/ct2022.pdf',[[2,3,4,5,6],[7,8,9,10,11],[12,13,14,15,16]],[52],3)],
}
RECENT={
 2023:[('ЦЭ','/tmp/rus_agent/pdf/ce2023.pdf',[[3,4,5,6],[7,8,9,10]],[23],2),
       ('ЦТ','/tmp/rus_agent/pdf/ct2023.pdf',[[2,3,4,5],[6,7,8,9]],[22],2)],
 2024:[('ЦЭ','/tmp/rus_agent/pdf/local2024.pdf',[[2,3,4,5,6],[7,8,9,10,11]],[27],2),
       ('ЦТ','/tmp/rus_agent/pdf/local2024.pdf',[[12,13,14,15,16],[17,18,19,20,21]],[27],2)],
 2025:[('ЦЭ','/tmp/rus_agent/pdf/ct2025.pdf',[[2,3,4,5,6],[7,8,9,10,11]],[27,28],2),
       ('ЦТ','/tmp/rus_agent/pdf/ct2025.pdf',[[12,13,14,15,16],[17,18,19,20,21]],[27,28],2)],
 2026:[('ЦЭ','/tmp/rus_agent/pdf/ct2026.pdf',[[2,3,4,5,6],[7,8,9,10,11]],[27,28],2),
       ('ЦТ','/tmp/rus_agent/pdf/ct2026.pdf',[[12,13,14,15,16],[17,18,19,20,21]],[27,28],2)],
}
CORR={
 (2024,1,'B19'):'А3Б1В5Г3',(2024,1,'B20'):'А3Б1В3Г2',(2024,1,'B21'):'А4Б1В5Г2',(2024,1,'B22'):'А5Б1В6Г4',
 (2024,2,'B19'):'А1Б3В5Г3',(2024,2,'B20'):'А1Б3В2Г2',(2024,2,'B21'):'А2Б5В4Г1',(2024,2,'B22'):'А5Б1В4Г6',
}
def run_year(year):
    res=[]
    entries=RECENT.get(year) or CFG.get(year)
    for typ,pdf,blocks,keypages,nvar in entries:
        tag=f'{year}_{typ}'
        out,pa,pb=B.build_book(pdf,tag,blocks,keypages)
        for v in out:
            for t in v['tasks']:
                key=(year,v['variant'],t['part']+str(t['num']))
                if key in CORR: t['answer']=CORR[key]; t['answerUncertain']=False
            if t['answerUncertain'] and t['part']+str(t['num']) not in v['unknown']:
                v['unknown'].append(t['part']+str(t['num']))
        res.append({'year':year,'type':typ,'variants':out,'partA':pa,'partB':pb})
        print(year,typ,'partA',pa,'partB',pb,'variants',[(v['variant'],len(v['tasks']),len(v['unknown'])) for v in out],flush=True)
    json.dump(res,open(f'/tmp/rus_agent/out/rus_{year}.json','w'),ensure_ascii=False,indent=1)
    return res

if __name__=='__main__':
    for y in [int(x) for x in sys.argv[1:]]:
        run_year(y)
