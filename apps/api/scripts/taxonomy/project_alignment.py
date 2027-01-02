"""Project classifications for a frozen two-source preview. No live writes.
The candidate graph belongs to one input snapshot. A user-facing name is never a key.
"""
from collections import Counter, defaultdict
from contextlib import closing
import csv
from dataclasses import dataclass
from functools import lru_cache
import json
import os
import re
import sqlite3
from align import ALIGNED, authors, same_author
from backbone import birth, connect_source
from ingest import A, CN, COL, ROOT, OUT, load, digest, require, search_name
from regional_candidates import PREV, CHOICES, SPECIFIC, plain
from review import write
from screen import near,stem

LEVELS='kingdom phylum class order family genus species subspecies variety form'.split()
LOWER=SPECIFIC-{'species'}
SPECIAL={'subgenus':'genus','subfamily':'family','suborder':'order','subclass':'class','subphylum':'phylum'}
NEIGHBORS=({'Chromista','Protozoa','Plantae','Fungi'},)
PACKS={'animals':{'Animalia'},'plants':{'Plantae'},'other':{'Fungi','Chromista','Protozoa'}}
R1=ROOT/'taxonomy-sources-r1'
R2=ROOT/'taxonomy-synonyms-r2'

def records(file):
    with file.open(encoding='utf-8-sig',newline='') as f:
        yield from csv.DictReader(f,delimiter='\t')

def same_year(a,b):
    x,y=authors(a)[1],authors(b)[1]
    return bool(x and x==y)

def soft_author(a,b):
    ax,bx=authors(a),authors(b)
    if same_author(ax,bx):return True
    if ax[1] and bx[1] and ax[1]!=bx[1]:return False
    def tokens(text):
        return [n for n in re.findall(r'[^\W\d_]+',text.casefold()) if len(n)>1 and n not in ('et','and','ex','in')]
    u,v=tokens(a),tokens(b)
    return bool(u and v and u==v and any(len(x)>2 for x in u))

@dataclass(frozen=True)
class Source:
    key:str
    name:str
    rank:str
    kingdom:str
    author:str
    parent:str
    original:str
    prior:str|None
    origin:str

@dataclass(frozen=True)
class Node:
    tid:str
    name:str
    rank:str
    kingdom:str
    author:str
    parent:str|None
    species:str|None
    depth:int
    state:str

def neighboring(a,b):
    return a!=b and any({a,b} <= s for s in NEIGHBORS)

def load_choices(options,local,folder):
    decisions={}
    for tag,kingdoms in PACKS.items():
        keys={k for k,v in options.items() if len(v)>1 and local[k].kingdom in kingdoms}
        batch={}
        for v in records(folder/tag/'decisions.tsv'):
            k,d,t,n=(v[z].strip() for z in ('external','decision','taxon_id','reason'))
            require(k in keys and k not in batch and n,'Wrong review group, duplicate, or missing reason '+k)
            require((d=='hold' and not t) or (d=='map' and t in options[k]),'Unlisted decision '+k)
            batch[k]=(t,n)
        require(set(batch)==keys,f'{tag}: expected {len(keys)}, got {len(batch)}')
        decisions.update(batch)
    require(len(decisions)==sum(len(v)>1 for v in options.values()),'Missing review group')
    return decisions

def hints():
    """Preserve reviewed redirects, prevent a known conflicting alias from being reissued."""
    prior=load(R1/'audit.json')
    latest=load(R2/'audit.json')
    require(prior['hashes']['verified.tsv']==digest(R1/'verified.tsv') and
            latest['hashes']['aliases.tsv']==digest(R2/'aliases.tsv') and
            latest['hashes']['ledger.tsv']==digest(R2/'ledger.tsv'),'Reviewed data changed')
    require(load(R1/'report.json')['hashes']['evidence-all.tsv']==digest(R1/'evidence-all.tsv'),'R1 evidence changed')
    reviewed={v['external']:v for v in records(R1/'verified.tsv')}
    for v in records(R2/'aliases.tsv'):
        require(v['external'] not in reviewed,'Duplicate reviewed identity')
        reviewed[v['external']]=dict(v,decision='merge-proposal')
    blocked={v['external']:v['decision'] for v in records(R2/'ledger.tsv') if v['decision']!='merge-proposal'}
    for v in records(R1/'evidence-all.tsv'):
        k=v['external']
        if k in reviewed:continue
        if v['status']=='synonym' or (v['accepted_name'] and plain(search_name(v['accepted_name']))!=plain(search_name(v['name']))):
            blocked.setdefault(k,'other-acceptance')
    return reviewed,blocked

def canon_form(r,par):
    """Do not invent a Latin combination after a genus move."""
    name=search_name(r.name)
    if r.rank not in SPECIFIC:
        return bool(re.fullmatch('[a-z][a-z-]+',name)) and name not in {
            'incertae','unknown','unplaced','unassigned','unclassified','unidentified','other'}
    prefix=search_name(par.name)+' '
    if not name.startswith(prefix):return False
    tail=name[len(prefix):]
    marker={'subspecies':'subsp. ','variety':'var. ','form':'f. ','species':''}[r.rank]
    return (tail.startswith(marker) and re.fullmatch('[a-z][a-z-]+',tail[len(marker):]) is not None
            and tail[len(marker):] not in ('sp','spp','unknown','unidentified','indet'))

class Plan:
    def __init__(self,db,partial=False):
        self.db=db
        self.node=lru_cache(maxsize=None)(self._node)
        self.local={v[0]:Source(*v) for v in db.execute("""SELECT u.external,u.name,u.rank,u.kingdom,u.author,
                u.parent,a.reason,a.taxon_id,u.ref FROM src.usage u JOIN alignment a USING(source,external)
                WHERE u.source=? AND u.status='accepted'""",(CN,))}
        self.options=defaultdict(dict)
        for k,t,e in db.execute("SELECT external,taxon_id,evidence FROM alternative WHERE source=?",(CN,)):
            if k in self.local and self.local[k].original=='conflict':self.options[k][t]=e
        require(len(self.options)==sum(r.original=='conflict' for r in self.local.values()),'Candidate graph changed')
        self.decisions={} if partial else load_choices(self.options,self.local,CHOICES)
        self.reviewed,self.blocked=hints()
        self.matches={k:r.prior for k,r in self.local.items() if r.prior}
        self.actions={}
        self.new={}
        self.pending=defaultdict(list)
        self.registered=defaultdict(set)
        self.holds={r['key'][2:] for r in records(A/'china-final/exceptions.tsv')}
        require(digest(OUT/'spelling-candidates.tsv')==load(OUT/'spelling.json')['hash'],'Unverified spelling input')
        for hit in records(OUT/'spelling-candidates.tsv'):self.pending[hit['external']].append(hit)
        self.cn_names=Counter((r.kingdom,r.rank,search_name(r.name)) for r in self.local.values())
        self.usage_cache={}
        self.forbidden=defaultdict(set)
        for k, in db.execute("SELECT DISTINCT dispatch_cn FROM src.world WHERE owner='A'"):
            if k in self.local and self.local[k].original=='unlinked':self.forbidden[k].add('legacy-link')

    def _node(self,tid):
        row=self.db.execute("""SELECT taxon_id,canonical,rank,kingdom,authority,parent_id,species_id,depth,state
                            FROM taxon WHERE taxon_id=?""",(tid,)).fetchone()
        return Node(*row) if row else None

    def get(self,tid):
        return self.new.get(tid) or self.node(tid)

    def path(self,tid):
        while tid:
            node=self.get(tid)
            yield node
            tid=node.parent

    def parent_ok(self,r,t):
        parent=self.local.get(r.parent)
        if not parent:return False
        return any(p.tid==self.matches.get(r.parent) or
                   (p.rank==parent.rank and search_name(p.name)==search_name(parent.name)) for p in self.path(t.parent))

    def common(self,r,t,ranks):
        upstream={p.rank:p for p in self.path(t.parent)}
        p=r.parent
        while p:
            old=self.local[p]
            node=upstream.get(old.rank)
            if node and old.rank in ranks and (self.matches.get(p)==node.tid or
                search_name(old.name)==search_name(node.name)):return True
            p=old.parent
        return False

    def separate_class(self,r,t):
        """An arthropod genus cannot cross between insects and crustaceans
        or arachnids on a spelling alone. Both lineages must be positively
        identified, so revised class names and incomplete lines don't veto a match.
        """
        if r.kingdom!='Animalia' or r.rank!='genus' or t.rank!='genus':return False
        cn={}
        p=r.parent
        while p:
            x=self.local[p]
            cn[x.rank]=x.name
            p=x.parent
        world={p.rank:p.name for p in self.path(t.parent)}
        classes={cn.get('class'),world.get('class')}
        return (cn.get('phylum')==world.get('phylum')=='Arthropoda' and 'Insecta' in classes
                and bool(classes.intersection({'Arachnida','Malacostraca','Maxillopoda','Chilopoda',
                                                'Diplopoda','Branchiopoda','Ostracoda','Pycnogonida'}))
                and bool(cn.get('order') and world.get('order') and cn['order']!=world['order']))

    def unique(self,r,t,why):
        if not t or t.state!='candidate' or t.kingdom!=r.kingdom:return '', 'exceptional-state'
        if self.separate_class(r,t):
            parent=self.get(self.matches.get(r.parent))
            if not parent or parent.rank not in ('family','subfamily'):return '','incompatible-class'
            return self.extend(r,parent,'regional-homonym')
        # "ambiguous synonym" contains the word "synonym" but cannot
        # establish a redirect. Evaluate each source assertion separately.
        why=';'.join(e for e in why.split(';') if e.split('/',1)[0] in
                     {'accepted','synonym','shared-synonym-needs-review'})
        if not why:return '','ambiguous-usage'
        if t.rank!=r.rank:
            if t.rank in SPECIAL and SPECIAL[t.rank]==r.rank and (
                    search_name(t.name.split('(')[-1].rstrip(')'))==search_name(r.name) or
                    ('synonym/strict/' in why and self.parent_ok(r,t))):
                return t.tid,'global-subrank'
            # An accepted infraspecific name may be recognised locally even
            # when the backbone treats it as a synonym of the parent species.
            if (r.rank in LOWER and t.rank=='species' and t.tid==self.matches.get(r.parent)
                    and 'synonym/strict/' in why and canon_form(r,t)):
                return self.extend(r,t,'regional-subrank')
            if (r.rank in LOWER and t.rank=='species' and t.tid!=self.matches.get(r.parent)
                and 'synonym/strict/same-author' in why and self.common(r,t,{'genus','family'})
                and stem(r.name.split()[-1])==stem(t.name.split()[-1])):
                return t.tid,'global-elevated'
            if (r.rank=='species' and t.rank in LOWER and 'synonym/strict/same-author' in why
                and self.common(r,t,{'genus','family'}) and stem(r.name.split()[-1])==stem(t.name.split()[-1])):
                return t.tid,'global-reclassified'
            return '', 'rank-review'
        parent=self.parent_ok(r,t)
        if search_name(r.name)==search_name(t.name) and 'accepted/strict/' in why:
            if parent:return t.tid,'name-parent'
            if same_year(r.author,t.author):return t.tid,'name-year'
            if soft_author(r.author,t.author):return t.tid,'name-author'
            if self.common(r,t,{'genus','family','order','class','phylum'}):return t.tid,'name-branch'
            return '','different-branch'
        if 'synonym/strict/' in why:
            if parent or self.common(r,t,{'genus','family','order'}):return t.tid,'global-synonym'
            if r.rank not in SPECIFIC and self.common(r,t,{'class','phylum'}):return t.tid,'global-upper-synonym'
            if self.verified_alias(r,t):return t.tid,'alias-author'
            return '','alias-branch'
        if 'shared-synonym' in why:
            if self.common(r,t,{'genus','family'}) and (soft_author(r.author,t.author) or
                  (same_year(r.author,t.author) and stem(r.name.split()[-1])==stem(t.name.split()[-1]))):
                return t.tid,'shared-name-branch'
            return '','indirect-review'
        if 'punctuation/' in why and parent and (soft_author(r.author,t.author) or same_year(r.author,t.author)):
            return t.tid,'name-hyphen'
        return '','ambiguous-usage'

    def verified_alias(self,r,t):
        for author in self.db.execute("""SELECT u.author FROM src.usage u JOIN alignment a ON
               a.source=u.source AND a.external=u.target WHERE u.source=? AND u.lookup=?
               AND u.status='synonym' AND a.taxon_id=?""",(COL,search_name(r.name),t.tid)):
            if soft_author(r.author,author[0]):return True
        return False

    def extend(self,r,parent,rule='regional-add'):
        if not parent or parent.state!='candidate':return '','parent-unavailable'
        if parent.kingdom!=r.kingdom and not (neighboring(parent.kingdom,r.kingdom)
            and self.local[r.parent].name==parent.name and parent.rank not in ('kingdom','phylum')):
            return '','parent-kingdom'
        if r.rank=='species' and parent.rank not in ('genus','subgenus'):return '','parent-rank'
        if r.rank in LOWER and parent.rank!='species':return '','parent-rank'
        if r.rank not in SPECIFIC and parent.species:return '','parent-rank'
        if not canon_form(r,parent):return '','name-parent-mismatch'
        sig=parent.kingdom,r.rank,search_name(r.name)
        if self.cn_names[r.kingdom,r.rank,sig[2]]!=1 or self.registered[sig]:return '','duplicate-regional-name'
        if parent.rank==r.rank:return '','same-level'
        clashes=self.db.execute("""SELECT DISTINCT t.taxon_id FROM name_index i JOIN taxon t USING(taxon_id)
                 WHERE lookup=? AND t.kingdom=? AND t.rank=?""",(sig[2],parent.kingdom,r.rank)).fetchall()
        if clashes and (rule!='regional-homonym' or
                        not all(self.separate_class(r,self.get(uid)) for uid, in clashes)):
            return '','existing-name'
        tid=birth(CN,r.key)
        require(not self.get(tid) and not self.db.execute('SELECT 1 FROM concept WHERE taxon_id=?',(tid,)).fetchone(),
                'Previously registered concept '+tid)
        self.new[tid]=Node(tid,r.name,r.rank,parent.kingdom,r.author,parent.tid,
                           tid if r.rank=='species' else parent.species,parent.depth+1,'candidate')
        self.registered[sig].add(tid)
        return tid,rule

    def destination(self,hit):
        if hit['source']==CN:return self.matches.get(hit['destination'])
        key=hit['destination']
        if key not in self.usage_cache:
            row=self.db.execute("SELECT taxon_id FROM alignment WHERE source=? AND external=?",(COL,key)).fetchone()
            self.usage_cache[key]=row[0] if row else None
        return self.usage_cache[key]

    def regional(self,r):
        if r.key in self.reviewed:
            v=self.reviewed[r.key]
            require(r.name==v['name'] and r.rank=='species','Reviewed record changed')
            if v['decision']=='merge-proposal':
                t=self.node(v['taxon_id'])
                require(t and (t.kingdom,t.rank,t.name,t.state)==(r.kingdom,r.rank,v['target_name'],'candidate'),
                        'Invalid reviewed alias')
                return t.tid,'reviewed-alias'
            tid,reason=self.extend(r,self.get(self.matches.get(r.parent)),'reviewed-add')
            require((tid,self.get(tid).parent if tid else None)==(v['taxon_id'],v['parent_id']),'Reviewed parent changed '+r.key)
            return tid,reason
        if r.key in self.blocked:return '','review-'+self.blocked[r.key]
        good=defaultdict(set)
        warnings=set(self.forbidden[r.key])
        for h in self.pending[r.key]:
            basis=h['basis']
            tid=self.destination(h)
            if not tid:
                if basis in ('normalized','shared-alias'):warnings.add('unresolved-other')
                if h['source']==CN and basis=='near-spelling' and soft_author(r.author,h['authority']):
                    warnings.add('regional-spelling')
                continue
            t=self.get(tid)
            if not t:continue
            if t.kingdom!=r.kingdom:
                # The earlier bacterial "kingdom" is a domain in the global tree.
                # Resolve matching descendants, never equate the root with a namesake genus.
                if basis=='normalized':
                    if (r.rank==t.rank and t.state=='candidate' and h['status']=='accepted'
                            and search_name(r.name)==search_name(t.name)):
                        if r.kingdom=='Bacteria' and any(x.rank=='domain' and x.name=='Bacteria' for x in self.path(tid)):
                            good[tid].add('domain-bridge')
                        elif neighboring(r.kingdom,t.kingdom) and (
                              (r.rank in SPECIFIC and (soft_author(r.author,t.author) or same_year(r.author,t.author))
                               and (self.common(r,t,{'family','order'}) or self.parent_ok(r,t))) or
                              (r.rank not in SPECIFIC and self.parent_ok(r,t) and r.rank in ('genus','family','order'))):
                            good[tid].add('kingdom-revision')
                    # An unrelated animal namesake cannot veto a regional algal genus.
                    if (r.rank in SPECIFIC or neighboring(r.kingdom,t.kingdom)
                        or r.kingdom=='Bacteria'):warnings.add('different-kingdom')
                continue
            if t.state!='candidate' or h['status'] not in ('accepted','synonym'):
                if basis in ('normalized','shared-alias'):warnings.add('other-state')
                continue
            if t.rank!=r.rank or (h['rank'] and h['rank']!=r.rank):
                if (r.rank in LOWER and basis=='shared-alias' and t.rank=='species'
                    and t.tid==self.matches.get(r.parent) and canon_form(r,t)):
                    continue
                if basis in ('normalized','shared-alias'):warnings.add('rank-review')
                continue
            pa=self.parent_ok(r,t)
            same=soft_author(r.author,h['authority'])
            yr=same_year(r.author,h['authority'])
            if basis=='normalized':
                warnings.add('normalized')
                if (pa or same or yr) and h['source']==COL:good[tid].add('normalized-name')
            elif basis=='higher-spelling':
                # Many genera differ by a letter. Never merge solely on that basis.
                if pa and r.rank=='family' and h['lookup'].rstrip('e')==search_name(r.name).rstrip('e'):
                    good[tid].add('family-ending')
                elif pa:warnings.add('higher-spelling')
            elif basis=='shared-alias':
                warnings.add('shared-alias')
                if (same or soft_author(r.author,t.author)) and self.common(r,t,{'family','genus'}):
                    good[tid].add('old-name-bridge')
            elif basis=='same-author-epithet':
                if self.common(r,t,{'family','genus'}) and r.rank=='species':
                    warnings.add('author-epithet')
                    if (yr and (pa or r.author.strip().startswith('(') or t.author.strip().startswith('('))):
                        good[tid].add('genus-move')
                elif pa:warnings.add('author-epithet')
            elif basis in ('near-spelling','grammatical-ending') and (pa or self.common(r,t,{'genus'})):
                warnings.add('near-spelling')
                # Two real species can have near names and the same author; require
                # the same year or a grammatical ending plus a consistent author.
                if same and (yr or stem(search_name(r.name).split()[-1])==stem(h['lookup'].split()[-1])):
                    good[tid].add('spelling-author')
        if len(good)>1:return '','competing-spellings'
        if good and not warnings.intersection({'other-state','unresolved-other','rank-review'}):
            tid=next(iter(good))
            return tid,sorted(good[tid])[0]
        if warnings:return '','check-'+','.join(sorted(warnings))
        if r.key in self.holds or r.origin not in ('CN-column','CN-accepted-binomial','CN-explicit-marker+matched-accepted'):
            return '','prior-exception'
        if r.kingdom=='Bacteria':return '','domain-review'
        return self.extend(r,self.get(self.matches.get(r.parent)))

    def run(self):
        for r in sorted(self.local.values(),key=lambda x:(LEVELS.index(x.rank),x.key)):
            if r.prior:continue
            options=self.options.get(r.key,{})
            if len(options)>1:
                tid,reason=self.decisions.get(r.key,('','review in progress'))
                if tid:
                    t=self.node(tid)
                    require((t.kingdom,t.rank,t.state)==(r.kingdom,r.rank,'candidate'),'Invalid review '+r.key)
                rule='group-choice' if tid else 'group-hold'
            else:
                reason=''
                if options:
                    tid=next(iter(options))
                    tid,rule=self.unique(r,self.node(tid),options[tid])
                else:tid,rule=self.regional(r)
            if tid:self.matches[r.key]=tid
            self.actions[r.key]=(tid,rule,reason)
        # A column heading with no surviving descendants must not leave a
        # second, empty hierarchy beside the accepted international branch.
        used={node.parent for node in self.new.values()}-set(self.new)
        for node in sorted(list(self.new.values()), key=lambda x:-x.depth):
            if node.rank in SPECIFIC or node.tid in used:used.add(node.parent)
        empty={i for i,t in self.new.items() if i not in used and t.rank not in SPECIFIC}
        for key,(tid,_,_) in self.actions.items():
            if tid in empty:
                self.actions[key]=('','empty-regional-branch','')
                self.matches.pop(key,None)
        for tid in empty:del self.new[tid]
        require(set(self.actions)=={k for k,r in self.local.items() if not r.prior},'Missing decision')
        require(set(self.reviewed)<=self.matches.keys(),'Lost prior approval')

    def write(self):
        rows=[]
        for key,(tid,rule,why) in sorted(self.actions.items()):
            r=self.local[key]
            t=self.get(tid) if tid else None
            rows.append((key,r.kingdom,r.rank,r.name,r.author,r.original,len(self.options.get(key,{})),
                         rule,tid,t.name if t else '',t.rank if t else '',t.parent if t else '',why))
        write('decisions-r3','external kingdom rank name authority previous candidates rule taxon_id target target_rank parent_id review',rows)
        write('local-extensions','taxon_id name rank kingdom parent_id species_id depth',
              ((t.tid,t.name,t.rank,t.kingdom,t.parent,t.species,t.depth) for t in sorted(self.new.values(),key=lambda t:t.tid)))
        def outcome(key,tid):
            if not tid:return 'hold'
            return 'new' if tid in self.new and tid==birth(CN,key) else 'map'
        totals=Counter(outcome(k,tid) for k,(tid,_,_) in self.actions.items())
        require(totals['new']==len(self.new),'Issued ID count mismatch')
        detail=Counter(rule for _,rule,_ in self.actions.values())
        print(totals,detail.most_common(16),flush=True)
        return {'totals':totals,'rules':detail,'sources':{src:Counter(
            outcome(key,tid)
            for key,(tid,_,_) in self.actions.items() if self.local[key].original==src) for src in ['conflict','unlinked']}}

def make_plan(partial=False):
    require(OUT!=PREV and OUT!=ROOT/'taxonomy-v1' and not ALIGNED.exists(),'Keep existing snapshots')
    old=load(PREV/'report.json')
    dbfile=PREV/'catalogue.sqlite'
    require(digest(dbfile)==old['sha256'][dbfile.name],'Invalid prior catalogue')
    with closing(sqlite3.connect(dbfile.as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        connect_source(db)
        db.execute('PRAGMA query_only=ON')
        plan=Plan(db,partial)
        plan.run()
        summary=plan.write()
    summary['partial']=partial
    files=[OUT/'decisions-r3.tsv',OUT/'local-extensions.tsv',OUT/'spelling-candidates.tsv']
    if not partial:files.extend(CHOICES/job/'decisions.tsv' for job in PACKS)
    summary['sha256']={str(f.relative_to(ROOT)):digest(f) for f in files}
    tmp=OUT/'r3.new'
    tmp.write_text(json.dumps(summary,indent=2,ensure_ascii=False),encoding='utf8')
    os.replace(tmp,OUT/'r3.json')
    return plan

if __name__=='__main__':
    import argparse
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--partial',action='store_true',help='Do not use incomplete reviews. Cannot be materialized.')
    make_plan(cli.parse_args().partial)
