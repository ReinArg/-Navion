(() => {
"use strict";
const DATA_URL = "data/characters.json";
const STORAGE_KEY = "navion-character-data-v1";
const PUBLISHER_URL = "https://navion-character-publisher.danilargyll.workers.dev";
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
            escapeHtml(person.displayName || person.name) + '</h3><p>' + escapeHtml(person.description) +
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
    const publishBox=document.createElement("div");
    publishBox.className="character-editor-publisher";
    publishBox.innerHTML='<label>Пароль публикации<input type="password" class="publisher-password" autocomplete="current-password" placeholder="Пароль Cloudflare Worker"></label><div class="character-editor-actions"><button type="button" class="character-editor-action publisher-login">Войти для публикации</button><button type="button" class="character-editor-action publisher-submit">Опубликовать на сайте</button></div><p class="publisher-status" role="status">Для публикации войдите с отдельным паролем Worker.</p>';
    form.appendChild(publishBox);
    const publisherPassword=$(".publisher-password",publishBox);
    const publisherStatus=$(".publisher-status",publishBox);
    const publisherLogin=$(".publisher-login",publishBox);
    const publisherSubmit=$(".publisher-submit",publishBox);
    let publisherAuthenticated=false;
    const fields=["name","displayName","description","page","portrait","musicTitle","music","info","abilities","spoiler"];
    let activeId=null;
    let portraitPreviewUrl=null;
    function updatePortraitPreview(source) {
        const image=$("#characterPortraitPreviewImage");
        const placeholder=$("#characterPortraitPlaceholder");
        if(!image || !placeholder) return;
        if(source) {
            image.src=source;
            image.hidden=false;
            placeholder.hidden=true;
        } else {
            image.removeAttribute("src");
            image.hidden=true;
            placeholder.hidden=false;
        }
    }
    function populate(person) {
        activeId=person.id;
        fields.forEach(key=>{form.elements[key].value=person[key]||"";});
        select.value=person.id;
        const pendingPortrait=mediaFiles.get(person.portrait);
        if(pendingPortrait) {
            if(portraitPreviewUrl) URL.revokeObjectURL(portraitPreviewUrl);
            portraitPreviewUrl=URL.createObjectURL(pendingPortrait);
            updatePortraitPreview(portraitPreviewUrl);
        } else {
            if(portraitPreviewUrl) URL.revokeObjectURL(portraitPreviewUrl);
            portraitPreviewUrl=null;
            updatePortraitPreview(person.portrait||"");
        }
        const musicName=$("#characterMusicFileName");
        if(musicName) musicName.textContent=person.music ? person.music.split("/").pop() : "Добавить музыку";
    }
    function refreshList() {
        select.innerHTML=characters.map(p=>'<option value="'+escapeHtml(p.id)+'">'+escapeHtml(p.name)+'</option>').join("");
        if(activeId && characters.some(p=>p.id===activeId)) populate(characters.find(p=>p.id===activeId));
        else if(characters[0]) populate(characters[0]);
    }
    select.addEventListener("change",()=>populate(characters.find(p=>p.id===select.value)));
    $("#characterNew").addEventListener("click",()=>{
        const newId="new-character-"+Date.now();
        const person={id:newId,name:"Новый персонаж",displayName:"Новый персонаж",description:"",page:"character.html?id="+encodeURIComponent(newId),portrait:"",musicTitle:"",music:"",info:"",abilities:"",spoiler:""};
        characters.push(person); refreshList(); populate(person); status.textContent="Новая карта создана. Заполните поля и сохраните.";
    });
    form.addEventListener("submit",event=>{
        event.preventDefault();
        const person=characters.find(p=>p.id===activeId);
        if(!person)return;
        fields.forEach(key=>person[key]=form.elements[key].value.trim());
        if(!person.id || person.id.startsWith("new-character-")){
            const transliteration={"а":"a","б":"b","в":"v","г":"g","д":"d","е":"e","ё":"e","ж":"zh","з":"z","и":"i","й":"y","к":"k","л":"l","м":"m","н":"n","о":"o","п":"p","р":"r","с":"s","т":"t","у":"u","ф":"f","х":"h","ц":"ts","ч":"ch","ш":"sh","щ":"shch","ъ":"","ы":"y","ь":"","э":"e","ю":"yu","я":"ya"};
            const slug=(person.name.toLowerCase().split("").map(ch=>transliteration[ch]??ch).join("").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,60)||"character");
            person.id=slug;
            person.page="character.html?id="+encodeURIComponent(slug);
        }
        try{localStorage.setItem(STORAGE_KEY,JSON.stringify(characters));status.textContent="Сохранено локально. Для отправки изменений на сайт нажмите «Опубликовать на сайте»."; }
        catch(error){status.textContent="Не удалось сохранить: возможно, переполнено хранилище браузера.";}
        activeId=person.id; refreshList(); renderPublicCards();
    });
    [["characterPortraitFile","portrait","images/"],["characterMusicFile","music","music/"]].forEach(([inputId,key,folder])=>{
        $("#"+inputId).addEventListener("change",event=>{
            const file=event.target.files[0]; if(!file)return;
            const path=folder+file.name.replace(/[^a-zA-Z0-9._-]/g,"-");
            form.elements[key].value=path;
            mediaFiles.set(path,file);
            if(key==="portrait") {
                if(portraitPreviewUrl) URL.revokeObjectURL(portraitPreviewUrl);
                portraitPreviewUrl=URL.createObjectURL(file);
                updatePortraitPreview(portraitPreviewUrl);
            } else {
                const musicName=$("#characterMusicFileName");
                if(musicName) musicName.textContent=file.name;
            }
            status.textContent="Медиафайл добавлен к карте.";
        });
    });
    refreshList();

    publisherLogin.addEventListener("click", async () => {
        const password=publisherPassword.value;
        if(!password){publisherStatus.textContent="Введите пароль публикации.";return;}
        publisherLogin.disabled=true;
        publisherStatus.textContent="Проверяем доступ…";
        try{
            const response=await fetch(PUBLISHER_URL+"/login",{
                method:"POST",credentials:"include",
                headers:{"content-type":"application/json"},
                body:JSON.stringify({password})
            });
            const result=await response.json().catch(()=>({}));
            if(!response.ok) throw new Error(result.error||("HTTP "+response.status));
            publisherAuthenticated=true;
            publisherPassword.value="";
            publisherStatus.textContent="Доступ для публикации получен. Теперь можно публиковать карты.";
        }catch(error){
            publisherStatus.textContent="Не удалось войти: "+error.message;
        }finally{publisherLogin.disabled=false;}
    });

    async function fileAsBase64(file){
        return new Promise((resolve,reject)=>{
            const reader=new FileReader();
            reader.onload=()=>resolve(String(reader.result).split(",")[1]||"");
            reader.onerror=()=>reject(new Error("Не удалось прочитать файл "+file.name));
            reader.readAsDataURL(file);
        });
    }

    publisherSubmit.addEventListener("click", async () => {
        if(!publisherAuthenticated){
            publisherStatus.textContent="Сначала нажмите «Войти для публикации».";
            return;
        }
        // Сохраняем текущую форму тем же способом, что и обычная кнопка.
        if(!form.reportValidity()) return;
        form.requestSubmit();
        publisherSubmit.disabled=true;
        publisherStatus.textContent="Подготавливаем персонажей и медиафайлы…";
        try{
            const media=[];
            for(const [path,file] of mediaFiles.entries()){
                media.push({path,base64:await fileAsBase64(file)});
            }
            const response=await fetch(PUBLISHER_URL+"/publish",{
                method:"POST",credentials:"include",
                headers:{"content-type":"application/json"},
                body:JSON.stringify({characters,media})
            });
            const result=await response.json().catch(()=>({}));
            if(!response.ok) throw new Error(result.error||("HTTP "+response.status));
            publisherStatus.textContent="Опубликовано. Карточек: "+result.published+", медиафайлов: "+result.media+". GitHub Pages обновится после сборки.";
        }catch(error){
            publisherStatus.textContent="Ошибка публикации: "+error.message;
        }finally{publisherSubmit.disabled=false;}
    });
}
loadCharacters();
})();