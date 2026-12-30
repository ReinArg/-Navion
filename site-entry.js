(() => {
 const segments=location.pathname.split("/").filter(Boolean);
 const basePath=segments.length>1?"/"+segments[0]+"/":"/";
 const relative=location.pathname.startsWith(basePath)?location.pathname.slice(basePath.length):location.pathname.replace(/^\//,"");
 if(window.self===window.top){
  const destination=relative+location.search+location.hash;
  location.replace(basePath+"index.html?page="+encodeURIComponent(destination));
  return;
 }
 const announce=()=>{
  const page=relative+location.search+location.hash;
  window.parent.postMessage({type:"navion-page",page},location.origin);
 };
 window.addEventListener("load",announce,{once:true});
 window.addEventListener("hashchange",announce);
})();