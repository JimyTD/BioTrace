"""Enrich an unreleased R3 build with existing Chinese names only.
Do not reinterpret classifications, resolve homonyms by popularity or change grades.
"""
from collections import Counter, defaultdict
from contextlib import closing
import ctypes
import json
import sqlite3
import sys

from align import authors,same_author
from display_zh import labels
from ingest import digest,load,OUT,ROOT,require,search_name
from prepare import copy_new
from synonym_regional import TAI,ZipFile,read

# Small project vocabulary for common upper nodes. Lower priority than the
# mainland checklist; these strings describe taxa, not UI labels.
COMMON={
    'Animalia':{'family':{'Felidae':'猫科','Canidae':'犬科','Ursidae':'熊科','Cervidae':'鹿科',
                           'Bovidae':'牛科','Suidae':'猪科','Anatidae':'鸭科','Ardeidae':'鹭科',
                           'Alcedinidae':'翠鸟科','Passeridae':'雀科','Culicidae':'蚊科'},
                'genus':{'Panthera':'豹属','Canis':'犬属','Felis':'猫属','Sus':'猪属','Ursus':'熊属',
                         'Passer':'麻雀属','Egretta':'白鹭属','Alcedo':'翠鸟属','Ailuropoda':'大熊猫属'}},
    'Plantae':{'family':{'Rosaceae':'蔷薇科','Poaceae':'禾本科','Asteraceae':'菊科','Orchidaceae':'兰科',
                         'Fabaceae':'豆科','Ericaceae':'杜鹃花科','Pinaceae':'松科'},
               'genus':{'Oryza':'稻属','Rosa':'蔷薇属','Rhododendron':'杜鹃花属','Acer':'槭属',
                        'Quercus':'栎属','Pinus':'松属','Ficus':'榕属','Nelumbo':'莲属','Citrus':'柑橘属'}},
    'Fungi':{'genus':{'Pleurotus':'侧耳属','Agaricus':'蘑菇属','Amanita':'鹅膏属'}},
}
UPPER={'genus','family','subfamily','subgenus','superfamily','tribe','order','suborder','class','subclass','phylum'}
LOWER={'species','subspecies','variety','form'}

def simplified(text):
    if sys.platform!='win32':return text
    target=ctypes.create_unicode_buffer(3*len(text)+4)
    # Use the OS script conversion only. Preserve the original and provenance.
    n=ctypes.windll.kernel32.LCMapStringEx('zh-CN',0x02000000,text,-1,target,len(target),None,None,0)
    return target.value if n else text

def source():
    require(digest(TAI)==load(TAI.with_name(TAI.name+'.receipt.json'))['sha256'],'TaiCOL archive changed')
    vernacular=defaultdict(list)
    with ZipFile(TAI) as z:
        for v in read(z,'vernacular-name.csv'):
            if v['language']=='zho' and v['name'] and v['preferred']=='true':
                vernacular[v['taxonID']].append(v['name'])
        tax={v['ID']:(v['nameID'],v['parentID'],v['provisional']) for v in read(z,'taxon.csv')}
        names={v['ID']:(v['scientificName'],v['rank'],v['authorship']) for v in read(z,'name.csv')}
    for ref,raws in vernacular.items():
        if ref not in tax:continue
        key,parent,prov=tax[ref]
        if prov or key not in names:continue
        name,rank,au=names[key]
        if rank not in UPPER|LOWER:continue
        ancestors={}
        seen=set()
        while parent in tax and parent not in seen:
            seen.add(parent)
            key,parent,_=tax[parent]
            if key in names:
                n,r,_=names[key]
                ancestors[r]=n
        if not ancestors.get('kingdom'):continue
        for raw in raws:
            yield ref,name,rank,au,ancestors,raw

def insert(db):
    path_cache={}
    def path(tid):
        if tid not in path_cache:
            p,rank,name=db.execute('SELECT parent_id,rank,canonical FROM taxon WHERE taxon_id=?',(tid,)).fetchone()
            path_cache[tid]={**(path(p) if p else {}),rank:name}
        return path_cache[tid]
    def destination(name,k,r):
        hits={}
        for tid,author,src,ext in db.execute("""SELECT t.taxon_id,t.authority,i.source,i.external
             FROM name_index i JOIN taxon t USING(taxon_id)
             WHERE i.lookup=? AND t.kingdom=? AND t.rank=? AND t.canonical=?
             AND i.role='scientific' AND t.state='candidate' ORDER BY i.source,i.external""",
             (search_name(name),k,r,name)):
            hits.setdefault(tid,(tid,author,src,ext))
        if len(hits)==1:
            hit=next(iter(hits.values()))
            if db.execute("SELECT 1 FROM form WHERE taxon_id=? AND identity='O'",(hit[0],)).fetchone():return hit
    rows=[]
    def stage(hit,r,raw,ref,priority):
        tid,_,src,ext=hit
        converted=simplified(raw)
        for value,weight in [(converted,priority)]+([(raw,priority+10)] if converted!=raw else []):
            # A traditional suffix may differ. Validate its simplified spelling first.
            usable=list(labels(converted,r,'O'))
            if len(usable)!=1 or usable[0]!=converted:continue
            if value!=converted and len(value)!=len(converted):continue
            rows.append((tid,'O',value,search_name(value),src,ext,ref,raw,weight))
    for k,ranks in COMMON.items():
        for r,mapping in ranks.items():
            for name,zh in mapping.items():
                hit=destination(name,k,r)
                if hit:stage(hit,r,zh,'project-zh:'+name,15)
    for ref,name,r,au,anc,raw in source():
        hit=destination(name,anc['kingdom'],r)
        if not hit:continue
        ours=path(hit[0])
        # Require the enclosing branch as well as the exact accepted name.
        comparisons=[(anc[x],ours[x]) for x in ('species','genus','family','order','class','phylum')
                     if x in anc and x in ours]
        if not comparisons or comparisons[0][0]!=comparisons[0][1]:continue
        if r in LOWER and not same_author(authors(au),authors(hit[1])):continue
        stage(hit,r,raw,'TaiCOL:2026-12-22:'+ref,60)
    db.executemany('INSERT OR IGNORE INTO display_zh_name VALUES(?,?,?,?,?,?,?,?,?)',rows)
    db.execute("""INSERT INTO name_index
       SELECT DISTINCT n.lookup,n.label,n.taxon_id,'vernacular',n.source,n.external
       FROM display_zh_name n WHERE (n.basis LIKE 'TaiCOL:%' OR n.basis LIKE 'project-zh:%')
       AND NOT EXISTS (SELECT 1 FROM name_index i WHERE i.lookup=n.lookup AND i.taxon_id=n.taxon_id
                       AND i.source=n.source AND i.external=n.external AND i.role='vernacular')""")
    return dict(ordinary=db.execute("SELECT count(DISTINCT taxon_id) FROM display_zh_name WHERE identity='O'").fetchone()[0],
                domestic=db.execute("SELECT count(DISTINCT taxon_id) FROM display_zh_name WHERE identity='D'").fetchone()[0],
                evidence=db.execute('SELECT count(*) FROM display_zh_name').fetchone()[0],
                added_index_rows=db.execute('SELECT changes()').fetchone()[0],
                archive_sha256=digest(TAI),archive_source='https://doi.org/10.15468/sxjnm6',
                script_conversion='Windows LCMapStringEx' if sys.platform=='win32' else 'original script')

def main(previous_name='taxonomy-v3b'):
    require(previous_name in ('taxonomy-v3b','taxonomy-v4'),'Expected a verified classification build')
    previous=ROOT/previous_name
    require(not OUT.exists() and OUT!=previous,'Pick a fresh label build')
    old=load(previous/'report.json')
    require(old['publication']=='draft','Preview required')
    stamp=old['sha256']['catalogue.sqlite']
    require(stamp==digest(previous/'catalogue.sqlite'),'Previous draft changed')
    tmp=OUT.with_name(OUT.name+'-staging')
    tmp.mkdir()
    for filename in ('catalogue.sqlite','sources.sqlite','r3.json','decisions-r3.tsv','local-extensions.tsv',
                     'spelling-candidates.tsv','spelling.json'):
        copy_new(previous/filename,tmp/filename)
    with closing(sqlite3.connect(tmp/'catalogue.sqlite')) as db:
        db.execute("PRAGMA foreign_keys=ON")
        with db:
            info=insert(db)
            db.execute("UPDATE snapshot SET value=? WHERE name='version'",(old['snapshot']+'-zh1',))
            db.executemany('INSERT INTO snapshot VALUES(?,?)',[('pre_labels_sha256',stamp),('label_source_sha256',info['archive_sha256'])])
    (tmp/'display-zh.json').write_text(json.dumps(info,ensure_ascii=False,indent=2),encoding='utf8')
    tmp.rename(OUT)
    print(info,flush=True)

if __name__=='__main__':
    import argparse
    cli=argparse.ArgumentParser()
    cli.add_argument('--base',default='taxonomy-v3b')
    main(cli.parse_args().base)
