import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type CatalogBranch, type CatalogSearchHit } from "../api";

/** Only the current neighbourhood is kept. It may be reused by the 3D view. */
export function useCatalogueBrowser(enabled: boolean, indexed: boolean, focusId: string | null) {
  const [page, setPage] = useState<{id:string; data:CatalogBranch} | null>(null);
  const [offset,setOffset] = useState<{id:string; value:number} | null>(null);
  const [query,setQuery] = useState("");
  const [hits,setHits] = useState<CatalogSearchHit[]>([]);
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState(false);
  const [searching,setSearching] = useState(false);
  const [searchFailed,setSearchFailed] = useState(false);
  const current = page?.id === focusId ? page.data : null;
  const start = offset?.id === focusId ? offset.value : 0;

  useEffect(() => {
    setQuery("");
    setOffset(null);
    setFailed(false);
  }, [focusId]);
  useEffect(() => {
    if (!enabled || !focusId || (!indexed && !focusId.startsWith("bt_"))) return;
    // An ordinary 3D move must not rebuild the scene whenever a branch is touched.
    if (!indexed && page) return;
    const controller = new AbortController();
    setBusy(true);
    setFailed(false);
    api.catalogueBranch(focusId,start,controller.signal).then(data=>{
      if (controller.signal.aborted) return;
      setPage(old=>{
        if (!start || old?.id !== focusId || old.data.version !== data.version) return {id:focusId,data};
        const unique = new Map([...old.data.children,...data.children].map(n=>[n.taxonId,n]));
        return {id:focusId,data:{...data,children:[...unique.values()]}};
      });
    }).catch(()=>{
      // An old static backbone node may have no unique corresponding catalogue node.
      if (!controller.signal.aborted && focusId.startsWith("bt_")) setFailed(true);
    }).finally(()=>{ if (!controller.signal.aborted) setBusy(false); });
    return ()=>{ controller.abort(); setBusy(false); };
  },[enabled,indexed,focusId,start]);

  useEffect(()=>{
    const q=query.trim();
    if (!enabled || !indexed || !q) {
      setHits([]);setSearching(false);setSearchFailed(false);
      return;
    }
    const controller=new AbortController();
    setSearchFailed(false);
    setSearching(true);
    setHits([]);
    const timer=window.setTimeout(()=>{
      api.catalogueSearch(q,controller.signal).then(r=>{
        if (!controller.signal.aborted) setHits(r.hits);
      }).catch(()=>{if (!controller.signal.aborted) setSearchFailed(true);})
        .finally(()=>{if (!controller.signal.aborted) setSearching(false);});
    },220);
    return ()=>{window.clearTimeout(timer);controller.abort();};
  },[enabled,indexed,query]);

  const paths=useMemo(()=>{
    if (!enabled || !page) return [];
    const { lineage,children }=page.data;
    return [lineage,...children.map(child=>[...lineage,child])];
  },[enabled,page]);
  const more=useCallback(()=>{
    if (focusId && current && current.next!==null && !busy) setOffset({id:focusId,value:current.next});
  },[focusId,current,busy]);
  return {enabled,paths,query,setQuery,hits,searching,busy,failed,searchFailed,more,current};
}
export type CatalogueBrowser = ReturnType<typeof useCatalogueBrowser>;
