(() => {
"use strict";
const DATA_URL = "data/characters.json";
const STORAGE_KEY = "navion-character-data-v1";
let characters = [];
const mediaFiles = new Map();
const $ = (selector, root=document) => root.querySelector(selector);
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));

async function loadCharacters() {
    try {
        const response = await fetch(DATA_URL, {cache:"no-store"});
        if (!response.ok) throw new Error("HTTP " + response.status);
        characters = await response.json();
    } catch (error) {
        characters = [];
        console.error("Не удалось загрузить карты персонажей:", error);
    }
    try {
        const local = localStorage.getItem(STORAGE_KEY);
        if (local) characters = JSON.parse(local);
    } catch (error) { console.warn("Локальные данные персонажей недоступны.", error); }
    renderPublicCards();
    renderCharacterPage();
    initializeCharacterEditor();
}

function renderPublicCards() {
    const container = $("#publicCharacterCards");
    if (!container) return;
    container.innerHTML = characters.map(person => {
        const href = person.page || ("character.html?id=" + encodeURIComponent(person.id));
        return '<a href="' + escapeHtml(href) + '" class="card"><h3>' +
            escapeHtml(person.name) + '</h3><p>' + escapeHtml(person.description) +
            '</p></a>';
    }).join("");
}

function applyToExistingProfile() {
    const file = location.pathname.split("/").pop();
    const person = characters.find(item => item.page === file || item.id + ".html" === file);
    if (!person || !$(".profile")) return;
    const heading = $(".page-heading");
    const portrait = $(".profile-portrait");
    const musicName = $(".music-name");
    const source = $(".character-audio source");
    const blocks = document.querySelectorAll(".profile-block");
    const spoiler = $(".spoiler-content");
    if (heading) heading.textContent = person.name;
    document.title = "Досье — " + person.name;
    if (portrait) { portrait.src = person.portrait || ""; portrait.alt = person.name; }
    if (musicName) musicName.textContent = person.musicTitle || "";
    if (source) { source.src = person.music || ""; source.parentElement.load?.(); }
    if (blocks[0]) blocks[0].innerHTML = "<h2>Общая информация</h2><p>" + escapeHtml(person.info).replace(/\n/g,"<br>") + "</p>";
    if (blocks[1]) blocks[1].innerHTML = "<h2>Способности</h2><p>" + escapeHtml(person.abilities).replace(/\n/g,"<br>") + "</p>";
    if (spoiler) spoiler.textContent = person.spoiler || "";
}

function renderCharacterPage() {
    if (document.body.dataset.characterTemplate !== "true") { applyToExistingProfile(); return; }
    const id = new URLSearchParams(location.search).get("id");
    const person = characters.find(item => item.id === id);
    const root = $("#dynamicCharacterProfile");
    if (!root) return;
    if (!person) { root.innerHTML = "<h1 class='page-heading'>Персонаж не найден</h1>"; return; }
    document.title = "Досье — " + person.name;
    root.innerHTML = '<h1 class="page-heading">' + escapeHtml(person.name) + '</h1>' +
      '<div class="profile"><aside class="profile-sidebar"><img class="profile-portrait" src="' + escapeHtml(person.portrait || "") + '" alt="' + escapeHtml(person.name) + '">' +
      '<div class="character-music"><div class="music-header"><span class="music-label">МУЗЫКАЛЬНАЯ ТЕМА</span><span class="music-name">' + escapeHtml(person.musicTitle || "") + '</span></div>' +
      '<div class="music-controls"><button class="music-play" type="button" aria-label="Воспроизвести">▶</button><div class="music-progress-area"><input class="music-progress" type="range" min="0" max="100" value="0"><div class="music-time"><span class="music-current">0:00</span><span class="music-duration">0:00</span></div></div></div>' +
      '<div class="music-volume"><span>VOL</span><input class="music-volume-slider" type="range" min="0" max="1" step="0.01" value="0.7"></div><audio class="character-audio" preload="metadata"><source src="' + escapeHtml(person.music || "") + '"></audio></div></aside>' +
      '<div class="profile-content"><section class="profile-block"><h2>Общая информация</h2><p>' + escapeHtml(person.info).replace(/\n/g,"<br>") + '</p></section>' +
      '<section class="profile-block"><h2>Способности</h2><p>' + escapeHtml(person.abilities).replace(/\n/g,"<br>") + '</p></section>' +
      '<details class="spoiler"><summary>Спойлер</summary><div class="spoiler-content">' + escapeHtml(person.spoiler || "") + '</div></details></div></div>';
    initializeMusicPlayer();
}

function initializeMusicPlayer() {
    document.querySelectorAll(".character-music").forEach(player => {
        if (player.dataset.initialized) return;
        player.dataset.initialized = "true";
        const audio=$(".character-audio",player), play=$(".music-play",player), progress=$(".music-progress",player),
          current=$(".music-current",player), duration=$(".music-duration",player), volume=$(".music-volume-slider",player);
        if (!audio || !play || !progress || !current || !duration || !volume) return;
        const fmt=s=>Number.isFinite(s)?Math.floor(s/60)+":"+String(Math.floor(s%60)).padStart(2,"0"):"0:00";
        play.addEventListener("click",()=>audio.paused?audio.play().catch(console.error):audio.pause());
        audio.addEventListener("play",()=>{play.textContent="Ⅱ";play.setAttribute("aria-label","Пауза");});
        audio.addEventListener("pause",()=>{play.textContent="▶";play.setAttribute("aria-label","Воспроизвести");});
        audio.addEventListener("loadedmetadata",()=>duration.textContent=fmt(audio.duration));
        audio.addEventListener("timeupdate",()=>{if(Number.isFinite(audio.duration)){progress.value=audio.currentTime/audio.duration*100;progress.style.setProperty("--progress",progress.value+"%");current.textContent=fmt(audio.currentTime);}});
        progress.addEventListener("input",()=>{if(Number.isFinite(audio.duration))audio.currentTime=progress.value/100*audio.duration;});
        volume.addEventListener("input",()=>audio.volume=Number(volume.value)); audio.volume=Number(volume.value);
    });
}

function initializeCharacterEditor() {
    const form=$("#characterForm");
    if (!form) return;
    const select=$("#characterSelect"), status=$("#characterEditorStatus");
    const fields=["name","description","page","portrait","musicTitle","music","info","abilities","spoiler"];
    let activeId=null;
    function populate(person) {
        activeId=person.id;
        fields.forEach(key=>{form.elements[key].value=person[key]||"";});
        select.value=person.id;
    }
    function refreshList() {
        select.innerHTML=characters.map(p=>'<option value="'+escapeHtml(p.id)+'">'+escapeHtml(p.name)+'</option>').join("");
        if(activeId && characters.some(p=>p.id===activeId)) populate(characters.find(p=>p.id===activeId));
        else if(characters[0]) populate(characters[0]);
    }
    select.addEventListener("change",()=>populate(characters.find(p=>p.id===select.value)));
    $("#characterNew").addEventListener("click",()=>{
        const person={id:"new-character-"+Date.now(),name:"Новый персонаж",description:"",page:"",portrait:"",musicTitle:"",music:"",info:"",abilities:"",spoiler:""};
        characters.push(person); refreshList(); populate(person); status.textContent="Новая карта создана. Заполните поля и сохраните.";
    });
    form.addEventListener("submit",event=>{
        event.preventDefault();
        const person=characters.find(p=>p.id===activeId);
        if(!person)return;
        fields.forEach(key=>person[key]=form.elements[key].value.trim());
        if(!person.id || person.id.startsWith("new-character-")){
            const slug=(person.name.toLowerCase().replace(/[^a-zа-яё0-9]+/gi,"-").replace(/^-|-$/g,"")||"character");
            person.id=slug;
            if(!person.page) person.page="character.html?id="+encodeURIComponent(slug);
        }
        try{localStorage.setItem(STORAGE_KEY,JSON.stringify(characters));status.textContent="Сохранено локально. Для публикации экспортируйте JSON и медиафайлы."; }
        catch(error){status.textContent="Не удалось сохранить: возможно, переполнено хранилище браузера.";}
        activeId=person.id; refreshList(); renderPublicCards();
    });
    [["characterPortraitFile","portrait","images/"],["characterMusicFile","music","music/"]].forEach(([inputId,key,folder])=>{
        $("#"+inputId).addEventListener("change",event=>{
            const file=event.target.files[0]; if(!file)return;
            mediaFiles.set(activeId+":"+key,file);
            form.elements[key].value=folder+file.name.replace(/[^a-zA-Z0-9._-]/g,"-");
            status.textContent="Файл выбран: "+file.name+". Он будет скачан отдельно при экспорте.";
        });
    });
    $("#characterExport").addEventListener("click",()=>{
        fields.forEach(key=>{const p=characters.find(item=>item.id===activeId);if(p)p[key]=form.elements[key].value.trim();});
        const blob=new Blob([JSON.stringify(characters,null,2)],{type:"application/json;charset=utf-8"});
        downloadBlob(blob,"characters.json");
        mediaFiles.forEach((file)=>downloadBlob(file,file.name));
        status.textContent="Экспорт запущен. Загрузите characters.json в папку data/, а медиафайлы — в images/ и music/.";
    });
    refreshList();
}
function downloadBlob(blob,name){
    const url=URL.createObjectURL(blob),a=document.createElement("a");
    a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
}
loadCharacters();
})();