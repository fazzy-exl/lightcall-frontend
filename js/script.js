const API = "https://lightcall-backend-va.onrender.com";

let currentUserId = null;
let currentChannelId = null;
let lastMessageUserId = null;
let currentServerId = null;
let activeVoiceChannelId = null;
let activeVoiceServerId = null;
let activeVoiceServerCode = null;
let lastOpenedChannelId = null;
let lastOpenedChannelName = null;
let lastOpenedChannelType = null; // "text" ou "voice"
let currentServerCode = null;

function getLastTextChannels() {
    try { return JSON.parse(localStorage.getItem("lastTextChannels")) || {}; }
    catch { return {}; }
}

function saveLastTextChannel(serverCode, id, name) {
    if (!serverCode) return;
    const all = getLastTextChannels();
    all[serverCode] = { id, name };
    localStorage.setItem("lastTextChannels", JSON.stringify(all));
}

const savedId = localStorage.getItem("userId");
if (savedId) currentUserId = savedId;

let textWs;

function connectTextWs() {
    textWs = new WebSocket("wss://lightcall-backend-va.onrender.com");

    textWs.onopen = () => {};

    textWs.onmessage = (event) => {
        const data = JSON.parse(event.data);
        if (data.type === "text_message" && data.channel_id == currentChannelId) {
            if (String(data.user_id) !== String(currentUserId)) {
                appendMessage(data);
                scrollToBottom();
            }
        }
        if (data.type === "voice_presence") {
            renderVoicePresence(data.channel_id, data.users);
        }
        if (data.type === "voice_presence_full") {
            Object.entries(data.presence).forEach(([chId, users]) => renderVoicePresence(chId, users));
        }
    };

    function renderVoicePresence(channelId, users) {
        const container = document.getElementById(`voice-presence-${channelId}`);
        if (!container) return;

        if (!users || !users.length) {
            container.innerHTML = "";
            return;
        }

        container.innerHTML = users.map(u => {
            const avatarHtml = u.avatar_url
                ? `<img class="voice-presence-avatar" src="${u.avatar_url}" alt="">`
                : `<div class="voice-presence-avatar voice-presence-initial" style="background:${stringToColor(u.username || "")}">${(u.username || "?").charAt(0).toUpperCase()}</div>`;
            return `
            <div class="voice-presence-user">
                ${avatarHtml}
                <span class="voice-presence-name">${escapeHtml(u.username || "")}</span>
            </div>
        `;
        }).join("");
    }

    textWs.onclose = () => {
        setTimeout(connectTextWs, 2000);
    };

    textWs.onerror = () => {
        textWs.close();
    };
}

connectTextWs();

function showPage(id) {
    document.querySelectorAll(".page").forEach(p => p.classList.remove("active"));
    const page = document.getElementById(id);
    if (page) page.classList.add("active");
}

function navigate(path) {
    history.pushState({}, "", path);
    router();

    // FIX : afficher le mini-call-bar si un call est actif et qu'on n'est pas dans le call
    const callPanel = document.getElementById("call-panel");
    const miniBar = document.getElementById("mini-call-bar");
    if (callPanel && callPanel.classList.contains("call-active") && miniBar) {
        miniBar.classList.remove("hidden");
        const miniName = document.getElementById("mini-call-name");
        if (miniName) miniName.textContent = document.getElementById("call-panel-name").textContent;
    }
}

function router() {
    const path = window.location.pathname;
    if (currentUserId) loadServers();

    if (path === "/" || path === "") { showPage("page-menu"); return; }

    const serverMatch = path.match(/^\/server\/([a-zA-Z0-9_-]+)(?:\/[^/]*)?\/?\s*$/);
    if (serverMatch) {
        showPage("page-server-view");
        loadServerByCode(serverMatch[1]);
        return;
    }

    showPage("page-menu");
}

window.onpopstate = () => router();

async function loadServers() {
    const list = document.getElementById("server-list");
    if (!list) return;
    if (!currentUserId) { list.innerHTML = ""; return; }

    try {
        const res = await fetch(`${API}/servers/${String(currentUserId)}`);
        if (!res.ok) return;
        const servers = await res.json();
        list.innerHTML = "";
        servers.forEach(server => {
            const btn = document.createElement("button");
            btn.className = "menu-item server-item";
            btn.textContent = server.name;
            btn.dataset.serverId = server.id;
            btn.dataset.serverName = server.name;
            btn.dataset.serverInviteCode = server.invite_code;
            btn.onclick = () => navigate(`/server/${server.invite_code}/${toSlug(server.name)}`);
            list.appendChild(btn);
        });
    } catch (err) { console.error("Erreur loadServers:", err); }
}

async function loadServer(serverId) {
    showPage("page-server-view");
    currentServerId = serverId;
    currentChannelId = null;
    lastMessageUserId = null;

    const chatPanel = document.getElementById("chat-panel");
    const chatPlaceholder = document.getElementById("chat-placeholder");
    if (chatPanel) chatPanel.classList.remove("active");
    if (chatPlaceholder) chatPlaceholder.style.display = "";

    const textList = document.getElementById("text-channels");
    const voiceList = document.getElementById("voice-channel-list");

    try {
        const res = await fetch(`${API}/servers/${serverId}/full`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        if (!data || data.error) {
            if (textList) textList.innerHTML = `<div style="padding:8px 14px;font-size:0.8rem;color:#f04747;">Erreur de chargement</div>`;
            return;
        }

        const sidebarName = document.getElementById("server-sidebar-name");
        if (sidebarName) sidebarName.textContent = data.name;

        if (textList) {
            textList.innerHTML = "";
            if (!data.text_channels?.length) {
                textList.innerHTML = `<div style="padding:8px 14px;font-size:0.8rem;color:#888;">Aucun salon</div>`;
            } else {
                data.text_channels.forEach((ch, index) => {
                    const div = document.createElement("div");
                    div.className = "ch-item";
                    div.dataset.channelId = ch.id;
                    div.innerHTML = `<span class="ch-icon">#</span>${ch.name}`;
                    div.onclick = () => openTextChannel(ch.id, ch.name);
                    textList.appendChild(div);
                    requestAnimationFrame(() => requestAnimationFrame(() => {
                        setTimeout(() => div.classList.add("visible"), index * 60);
                    }));
                });
            }
        }

        if (voiceList) {
            voiceList.innerHTML = "";
            if (!data.voice_channels?.length) {
                voiceList.innerHTML = `<div style="padding:8px 14px;font-size:0.8rem;color:#888;">Aucun salon</div>`;
            } else {
                data.voice_channels.forEach((ch, index) => {
                    const div = document.createElement("div");
                    div.className = "ch-item";
                    div.dataset.channelId = ch.id;
                    div.innerHTML = `<span class="ch-icon">🔊</span>${ch.name}`;
                    div.onclick = () => openVoiceChannel(ch.id, ch.name);
                    voiceList.appendChild(div);

                    const presenceDiv = document.createElement("div");
                    presenceDiv.className = "voice-presence-list";
                    presenceDiv.id = `voice-presence-${ch.id}`;
                    voiceList.appendChild(presenceDiv);

                    setTimeout(() => div.classList.add("visible"), index * 50);
                });
            }
        }

        // Table userId -> avatar_url, utilisée par call.js pour les tuiles vidéo
        window.memberAvatars = {};
        (data.members || []).forEach(m => { window.memberAvatars[m.id] = m.avatar_url; });

    } catch (err) {
        console.error("Erreur loadServer:", err);
        if (textList) textList.innerHTML = `<div style="padding:8px 14px;font-size:0.8rem;color:#faa61a;">Reconnexion...</div>`;
        setTimeout(() => loadServer(serverId), 2000);
    }
    // FIX : remettre le highlight du salon vocal actif (seulement si on est vraiment dans l'appel)
    const stillInCall = document.getElementById("call-panel")?.classList.contains("call-active");
    if (activeVoiceChannelId && stillInCall) {
        const activeItem = document.querySelector(`.ch-item[data-channel-id="${activeVoiceChannelId}"]`);
        if (activeItem) activeItem.classList.add("active-voice");
    }
}

// Quitte l'appel en cours avant de rejoindre un autre salon vocal
function leaveCurrentCallForSwitch() {
    if (typeof stopCall === "function") stopCall();
    const panel = document.getElementById("call-panel");
    if (panel) panel.style.display = "";            // enlève le "retract"
    document.getElementById("mini-call-bar")?.classList.add("hidden");
    document.getElementById("call-video-bubble")?.classList.add("hidden");
    const videos = document.getElementById("videos");
    if (videos) videos.innerHTML = "";
}

// Fenêtre de confirmation : quitter l'appel en cours pour rejoindre un autre salon
function askSwitchVoiceChannel(channelId, channelName) {
    const currentName = document.getElementById("call-panel-name")?.textContent || "l'autre salon";

    let popup = document.getElementById("switch-voice-popup");
    if (!popup) {
        popup = document.createElement("div");
        popup.id = "switch-voice-popup";
        popup.className = "popup hidden";
        popup.innerHTML = `
            <div class="popup-content" style="width:360px;">
                <h2>Changer de salon vocal ?</h2>
                <p id="switch-voice-text" style="color:#ccc;font-size:0.9rem;margin-bottom:14px;"></p>
                <div class="popup-buttons">
                    <button id="confirm-switch-voice" class="special-btn">Quitter et rejoindre</button>
                    <button id="cancel-switch-voice" class="special-btn cancel">Annuler</button>
                </div>
            </div>`;
        document.body.appendChild(popup);
    }

    popup.querySelector("#switch-voice-text").textContent =
        `Tu es déjà dans le salon vocal « ${currentName} ». Si tu continues, tu vas le quitter pour rejoindre « ${channelName} ».`;

    popup.querySelector("#confirm-switch-voice").onclick = () => {
        popup.classList.add("hidden");
        leaveCurrentCallForSwitch();
        openVoiceChannel(channelId, channelName, true);
    };
    popup.querySelector("#cancel-switch-voice").onclick = () => popup.classList.add("hidden");

    popup.classList.remove("hidden");
}

function openVoiceChannel(channelId, channelName, autoJoin = true) {
    lastOpenedChannelId = channelId;
    lastOpenedChannelName = channelName;
    lastOpenedChannelType = "voice";

    const callPanel = document.getElementById("call-panel");

    // Déjà dans un appel et on clique sur un AUTRE salon vocal : on demande confirmation
    const currentPanel = document.getElementById("call-panel");
    if (autoJoin && currentPanel && currentPanel.classList.contains("call-active") &&
        String(activeVoiceChannelId) !== String(channelId)) {
        askSwitchVoiceChannel(channelId, channelName);
        return;
    }

    // FIX : si on clique sur le salon où on est déjà (même en arrière-plan), on revient dedans au lieu de rejoindre
    if (callPanel.classList.contains("call-active") &&
        String(activeVoiceChannelId) === String(channelId)) {

        document.getElementById("chat-placeholder").style.display = "none";
        document.getElementById("chat-panel").classList.remove("active");
        callPanel.style.display = "";

        document.getElementById("mini-call-bar").classList.add("hidden");
        const bubble = document.getElementById("call-video-bubble");
        if (bubble) bubble.classList.add("hidden");

        document.querySelectorAll(".ch-item").forEach(el => el.classList.remove("active", "active-voice"));
        const activeItem = document.querySelector(`.ch-item[data-channel-id="${channelId}"]`);
        if (activeItem) activeItem.classList.add("active-voice");

        return;
    }

    activeVoiceServerCode = document.querySelector(`.server-item[data-server-id="${currentServerId}"]`)?.dataset.serverInviteCode || null;
    document.getElementById("chat-placeholder").style.display = "none";
    document.getElementById("chat-panel").classList.remove("active");
    callPanel.classList.add("active");
    document.getElementById("call-panel-name").textContent = channelName;

    const videos = document.getElementById("videos");
    if (videos) videos.innerHTML = "";

    document.querySelectorAll(".ch-item").forEach(el => el.classList.remove("active", "active-voice"));
    const activeItem = document.querySelector(`.ch-item[data-channel-id="${channelId}"]`);
    if (activeItem) activeItem.classList.add("active-voice");
    activeVoiceChannelId = channelId;
    activeVoiceServerId = currentServerId;

    document.getElementById("mini-call-bar").classList.add("hidden");

    if (typeof initCallPage === "function") initCallPage(channelId);

    // Le bouton Rejoindre n'apparaît que si on ne rejoint pas automatiquement
    const joinBtnEl = document.getElementById("joinBtn");
    if (joinBtnEl) joinBtnEl.style.display = autoJoin ? "none" : "block";

    if (autoJoin) {
        setTimeout(() => { if (typeof startCall === "function") startCall(channelId, videos); }, 100);
    }
    localStorage.setItem("lastChannel", JSON.stringify({ id: channelId, name: channelName, type: "voice", serverCode: currentServerCode }));
}

// Ferme la page d'un salon vocal où l'on n'est pas connecté (celle avec le bouton Rejoindre)
function closeIdleCallPanel() {
    const p = document.getElementById("call-panel");
    if (p && p.classList.contains("active") && !p.classList.contains("call-active")) {
        p.classList.remove("active");
        p.style.display = "";
        document.querySelectorAll(".ch-item").forEach(el => el.classList.remove("active-voice"));
    }
}

function openTextChannel(channelId, channelName) {
    lastOpenedChannelId = channelId;
    lastOpenedChannelName = channelName;
    lastOpenedChannelType = "text";

    const callPanel = document.getElementById("call-panel");
    if (callPanel && callPanel.classList.contains("call-active")) {
        callPanel.style.display = "none";
        const miniBar = document.getElementById("mini-call-bar");
        const miniName = document.getElementById("mini-call-name");
        if (miniBar) miniBar.classList.remove("hidden");
        if (miniName) miniName.textContent = document.getElementById("call-panel-name").textContent;
        if (typeof updateCallBubble === "function") updateCallBubble();
    } else {
        closeIdleCallPanel();
    }

    currentChannelId = channelId;
    lastMessageUserId = null;

    document.getElementById("chat-header-name").textContent = channelName;
    document.getElementById("chat-input").placeholder = `Message #${channelName}`;

    document.querySelectorAll(".ch-item").forEach(el => el.classList.remove("active"));
    const activeItem = document.querySelector(`.ch-item[data-channel-id="${channelId}"]`);
    if (activeItem) activeItem.classList.add("active");

    document.getElementById("chat-placeholder").style.display = "none";
    document.getElementById("chat-panel").classList.add("active");

    localStorage.setItem("lastChannel", JSON.stringify({ id: channelId, name: channelName, type: "text", serverCode: activeVoiceServerCode || document.querySelector(".server-item.active-server")?.dataset.serverInviteCode }));
    saveLastTextChannel(currentServerCode, channelId, channelName);
    return loadMessages(channelId);   // le verrou reste actif jusqu'à ce que les messages soient chargés
}

const miniCallReturn = document.getElementById("mini-call-return");
if (miniCallReturn) miniCallReturn.addEventListener("click", () => {
    document.getElementById("chat-panel").classList.remove("active");
    document.getElementById("chat-placeholder").style.display = "none";
    const callPanel = document.getElementById("call-panel");
    if (callPanel) callPanel.style.display = "";
    document.getElementById("mini-call-bar").classList.add("hidden");

    // FIX : recharger le bon serveur (celui du call)
    if (activeVoiceServerId && activeVoiceServerId !== currentServerId) {
        navigate(`/server/${activeVoiceServerCode}`);

        // FIX : attendre que le serveur charge puis afficher le call
        setTimeout(() => {
            const callPanel = document.getElementById("call-panel");
            if (callPanel) {
                callPanel.style.display = "";
                callPanel.classList.add("active");
            }
            document.getElementById("chat-panel").classList.remove("active");
            document.getElementById("chat-placeholder").style.display = "none";
            document.getElementById("mini-call-bar").classList.add("hidden");

            // Remettre le highlight du salon vocal
            const channelName = document.getElementById("call-panel-name").textContent;
            document.querySelectorAll(".ch-item").forEach(el => el.classList.remove("active", "active-voice"));
            document.querySelectorAll(".ch-item").forEach(el => {
                if (el.textContent.trim().includes(channelName)) el.classList.add("active-voice");
            });

            // Highlight du serveur actif
            document.querySelectorAll(".server-item").forEach(el => el.classList.remove("active-server"));
            const activeServer = document.querySelector(`.server-item[data-server-id="${activeVoiceServerId}"]`);
            if (activeServer) activeServer.classList.add("active-server");

        }, 800); // ← délai pour laisser le temps au serveur de charger
        return;
    }

    const channelName = document.getElementById("call-panel-name").textContent;
    document.querySelectorAll(".ch-item").forEach(el => el.classList.remove("active", "active-voice"));
    document.querySelectorAll(".ch-item").forEach(el => {
        if (el.textContent.trim().includes(channelName)) el.classList.add("active-voice");
    });

    // FIX : highlight du serveur où est le call, pas le serveur actuel
    document.querySelectorAll(".server-item").forEach(el => el.classList.remove("active-server"));
    const activeServer = document.querySelector(`.server-item[data-server-id="${activeVoiceServerId}"]`);
    if (activeServer) activeServer.classList.add("active-server");
});

function leaveCall() {
    const callPanel = document.getElementById("call-panel");
    if (!callPanel) return;
    if (!callPanel.classList.contains("active") && callPanel.style.display !== "none") return;

    const channelId = activeVoiceChannelId;
    // Est-ce qu'on est en train de regarder la page de l'appel (et pas un salon texte en arrière-plan) ?
    const viewingCall = callPanel.classList.contains("active") && callPanel.style.display !== "none";

    if (typeof stopCall === "function") stopCall();

    document.getElementById("mini-call-bar").classList.add("hidden");
    document.getElementById("call-video-bubble")?.classList.add("hidden");

    if (viewingCall && channelId) {
        // On reste sur la page du salon vocal, avec le bouton Rejoindre
        const videos = document.getElementById("videos");
        if (videos) videos.innerHTML = "";
        if (typeof initCallPage === "function") initCallPage(channelId);

        document.querySelectorAll(".ch-item").forEach(el => el.classList.remove("active", "active-voice"));
        document.querySelector(`.ch-item[data-channel-id="${channelId}"]`)?.classList.add("active");
        return;
    }

    // Appel quitté depuis la bulle pendant qu'on est sur un salon texte (ou ailleurs) :
    // on ne touche pas à l'écran, on retire seulement la surbrillance du salon vocal
    if (!viewingCall) {
        document.querySelectorAll(".ch-item.active-voice").forEach(el => el.classList.remove("active-voice"));
        return;
    }

    // Sur la page de l'appel, mais sans salon connu : on ferme comme avant
    callPanel.classList.remove("active");
    callPanel.style.display = "";
    document.getElementById("chat-placeholder").style.display = "";
    document.querySelectorAll(".ch-item").forEach(el => el.classList.remove("active", "active-voice"));
}

async function loadMessages(channelId) {
    const messagesDiv = document.getElementById("chat-messages");
    messagesDiv.innerHTML = `<div class="chat-loading">Chargement...</div>`;
    lastMessageUserId = null;

    try {
        const res = await fetch(`${API}/messages/${channelId}`);
        const messages = await res.json();
        messagesDiv.innerHTML = "";
        if (!messages.length) {
            messagesDiv.innerHTML = `<div class="chat-empty">Aucun message pour le moment.<br>Sois le premier à écrire !</div>`;
            return;
        }
        messages.forEach(msg => appendMessage(msg));
        scrollToBottom();
    } catch (err) {
        console.error("Erreur chargement messages:", err);
        messagesDiv.innerHTML = `<div class="chat-empty">Impossible de charger les messages.</div>`;
    }
}

const GROUP_WINDOW_MS = 7 * 60 * 1000; // messages d'une même personne regroupés dans cette fenêtre

function appendMessage(msg) {
    const messagesDiv = document.getElementById("chat-messages");
    if (!messagesDiv) return;

    const emptyMsg = messagesDiv.querySelector(".chat-empty");
    if (emptyMsg) emptyMsg.remove();

    const msgTime = new Date(msg.created_at).getTime();
    const time = new Date(msg.created_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

    let emojiClass = "";
    if (isEmojiOnlyMessage(msg.content)) {
        const count = countEmojis(msg.content);
        emojiClass = count <= 3 ? " emoji-only-big" : " emoji-only-medium";
    }

    lastMessageUserId = msg.user_id;

    // Même personne, dans la fenêtre de temps : on ajoute une ligne au bloc existant
    const last = messagesDiv.lastElementChild;
    const canGroup = last
        && last.classList.contains("chat-message")
        && last.dataset.userId === String(msg.user_id)
        && Math.abs(msgTime - Number(last.dataset.lastTime)) < GROUP_WINDOW_MS;

    if (canGroup) {
        const line = document.createElement("div");
        line.className = "chat-line";
        line.innerHTML = `
            <span class="chat-time-hover">${time}</span>
            <div class="chat-text${emojiClass}">${escapeHtml(msg.content)}</div>
        `;
        last.querySelector(".chat-bubble").appendChild(line);
        last.dataset.lastTime = msgTime;
        return;
    }

    // Sinon : nouveau bloc avec avatar + nom + heure
    const initial = (msg.username || "?").charAt(0).toUpperCase();
    const color = stringToColor(msg.username || "");

    const avatarHtml = msg.avatar_url
        ? `<img class="chat-avatar-img" src="${msg.avatar_url}" alt="">`
        : `<div class="chat-avatar" style="background:${color}">${initial}</div>`;

    const div = document.createElement("div");
    div.className = "chat-message";
    div.dataset.userId = String(msg.user_id);
    div.dataset.lastTime = msgTime;

    div.innerHTML = `
        <div class="chat-avatar-slot">${avatarHtml}</div>
        <div class="chat-bubble">
            <div class="chat-meta">
                <span class="chat-username" style="color:${color}">${escapeHtml(msg.username)}</span>
                <span class="chat-time">${time}</span>
            </div>
            <div class="chat-line">
                <div class="chat-text${emojiClass}">${escapeHtml(msg.content)}</div>
            </div>
        </div>
    `;
    messagesDiv.appendChild(div);
}

async function sendMessage() {
    if (!currentChannelId || !currentUserId) return;
    const input = document.getElementById("chat-input");
    const content = input.value.trim();
    if (!content) return;
    input.value = "";

    const emojiPicker = document.getElementById("emoji-picker");
    if (emojiPicker) emojiPicker.classList.add("hidden");

    try {
        const res = await fetch(`${API}/messages`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ channel_id: currentChannelId, user_id: currentUserId, content })
        });
        const msg = await res.json();
        if (msg.error) return;
        appendMessage(msg);
        scrollToBottom();
        if (textWs.readyState === WebSocket.OPEN) {
            textWs.send(JSON.stringify({ type: "text_message", channel_id: currentChannelId, ...msg }));
        }
    } catch (err) { console.error("Erreur envoi message:", err); }
}

function scrollToBottom() {
    const div = document.getElementById("chat-messages");
    if (div) div.scrollTop = div.scrollHeight;
}

function escapeHtml(text) {
    const d = document.createElement("div");
    d.appendChild(document.createTextNode(text));
    return d.innerHTML;
}

function stringToColor(str) {
    const colors = ["#5865f2","#43b581","#f04747","#faa61a","#7289da","#1abc9c","#e91e63","#ff5722","#9c27b0"];
    let hash = 0;
    for (let i = 0; i < str.length; i++) hash = str.charCodeAt(i) + ((hash << 5) - hash);
    return colors[Math.abs(hash) % colors.length];
}

function showToast(message, color = "#43b581") {
    const toast = document.getElementById("toast");
    toast.textContent = message;
    toast.style.background = color;
    toast.classList.add("show");
    setTimeout(() => toast.classList.remove("show"), 3000);
}

function updateAuthUI() {
    const loginBtn = document.querySelector(".login-btn");
    const signupBtn = document.querySelector(".signup-btn");
    const logoutBtn = document.getElementById("logout-btn");
    const settingsBtn = document.getElementById("settings-btn");

    if (currentUserId) {
        if (loginBtn) loginBtn.style.display = "none";
        if (signupBtn) signupBtn.style.display = "none";
        if (logoutBtn) logoutBtn.style.display = "block";
        if (settingsBtn) settingsBtn.style.display = "block";
    } else {
        if (loginBtn) loginBtn.style.display = "block";
        if (signupBtn) signupBtn.style.display = "block";
        if (logoutBtn) logoutBtn.style.display = "none";
        if (settingsBtn) settingsBtn.style.display = "none";
    }
}

let profileRetries = 0;
let appReadyNotified = false;

function notifyReadyOnce() {
    if (appReadyNotified) return;
    appReadyNotified = true;
    if (window.electronAPI && window.electronAPI.notifyAppReady) window.electronAPI.notifyAppReady();
}

function readProfileCache() {
    try {
        const c = JSON.parse(localStorage.getItem("userProfileCache") || "null");
        return c && String(c.id) === String(currentUserId) ? c : null;
    } catch (e) { return null; }
}

function saveProfileCache(data) {
    try {
        localStorage.setItem("userProfileCache", JSON.stringify({
            id: currentUserId,
            username: data.username,
            avatar_url: data.avatar_url || null,
            avatar_original: data.avatar_original || null
        }));
    } catch (e) { /* stockage plein ou bloqué : pas grave */ }
}

async function loadUserProfile() {
    const userIcon = document.getElementById("user-icon");
    const userInfo = document.getElementById("user-info");

    if (userIcon) userIcon.classList.add("ready");

    if (!currentUserId) {
        notifyReadyOnce();
        return;
    }

    // 1) Affichage immédiat depuis la copie locale (ou état de chargement)
    const cached = readProfileCache();
    if (cached) {
        if (userInfo && cached.username) userInfo.textContent = cached.username;
        applyUserAvatar(cached.avatar_url);
        currentAvatarDataUrl = cached.avatar_url || null;
        currentAvatarOriginalUrl = cached.avatar_original || cached.avatar_url || null;
        notifyReadyOnce(); // l'app est utilisable tout de suite
    } else if (userInfo) {
        userInfo.textContent = "Connexion…";
        if (userIcon) userIcon.classList.add("loading");
    }

    // 2) Vraies données depuis le serveur
    try {
        const res = await fetch(`${API}/users/${currentUserId}`);

        if (res.status === 404) {
            // Le compte n'existe vraiment plus : là, on déconnecte
            currentUserId = null;
            localStorage.removeItem("userId");
            localStorage.removeItem("userProfileCache");
            if (userIcon) userIcon.classList.remove("loading");
            updateAuthUI();
            notifyReadyOnce();
            return;
        }
        if (!res.ok) throw new Error("Serveur indisponible (" + res.status + ")");

        const data = await res.json();
        profileRetries = 0;
        if (userIcon) userIcon.classList.remove("loading");
        if (userInfo && data.username) userInfo.textContent = data.username;

        applyUserAvatar(data.avatar_url);
        currentAvatarDataUrl = data.avatar_url || null;
        currentAvatarOriginalUrl = data.avatar_original || data.avatar_url || null;
        saveProfileCache(data);
        notifyReadyOnce();
    } catch (err) {
        // Serveur qui dort ou réseau coupé : on garde ce qu'on affiche et on réessaie
        notifyReadyOnce();
        if (profileRetries < 6) {
            profileRetries++;
            setTimeout(loadUserProfile, 5000);
        }
    }
}

const contextMenu = document.getElementById("server-context-menu");
let selectedServerId = null;
let selectedServerInviteCode = null;
let selectedServerName = null;

if (contextMenu) {
    document.addEventListener("contextmenu", (e) => {
        const serverItem = e.target.closest(".server-item");
        if (!serverItem) return;
        e.preventDefault();
        selectedServerId = serverItem.dataset.serverId;
        selectedServerName = serverItem.dataset.serverName;
        selectedServerInviteCode = serverItem.dataset.serverInviteCode;
        contextMenu.style.left = e.pageX + "px";
        contextMenu.style.top = e.pageY + "px";
        contextMenu.classList.remove("hidden");
    });
    document.addEventListener("click", () => contextMenu.classList.add("hidden"));
}

const deleteOption = document.getElementById("delete-server-option");
const deleteConfirm = document.getElementById("delete-server-confirm");
const deleteText = document.getElementById("delete-server-text");

if (deleteOption) deleteOption.onclick = () => {
    contextMenu.classList.add("hidden");
    deleteText.textContent = `Supprimer le serveur "${selectedServerName}" ?`;
    deleteConfirm.classList.remove("hidden");
};

const cancelDelete = document.getElementById("cancel-delete-server");
if (cancelDelete) cancelDelete.onclick = () => deleteConfirm.classList.add("hidden");

const confirmDelete = document.getElementById("confirm-delete-server");
if (confirmDelete) confirmDelete.onclick = () => {
    fetch(`${API}/servers/${selectedServerId}/delete`, { method: "DELETE" })
        .then(res => res.json())
        .then(() => { deleteConfirm.classList.add("hidden"); loadServers(); navigate("/"); });
};

// --- Quitter un serveur (sans le supprimer) ---
const leaveOption = document.getElementById("leave-server-option");
const leaveConfirm = document.getElementById("leave-server-confirm");
const leaveText = document.getElementById("leave-server-text");

if (leaveOption) leaveOption.onclick = () => {
    contextMenu.classList.add("hidden");
    leaveText.textContent = `Quitter le serveur "${selectedServerName}" ?`;
    leaveConfirm.classList.remove("hidden");
};

const cancelLeave = document.getElementById("cancel-leave-server");
if (cancelLeave) cancelLeave.onclick = () => leaveConfirm.classList.add("hidden");

const confirmLeave = document.getElementById("confirm-leave-server");
if (confirmLeave) confirmLeave.onclick = async () => {
    leaveConfirm.classList.add("hidden");
    try {
        const res = await fetch(`${API}/servers/leave`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ server_id: selectedServerId, user_id: currentUserId })
        });
        const data = await res.json();
        if (!res.ok) {
            showToast(data.error || "Impossible de quitter le serveur", "#d9534f");
            return;
        }

        // On oublie ce serveur dans le cache
        for (const k in serverCache) {
            if (String(serverCache[k].id) === String(selectedServerId)) delete serverCache[k];
        }

        showToast("Tu as quitté le serveur");
        loadServers();
        if (String(currentServerId) === String(selectedServerId)) navigate("/");
    } catch (err) {
        showToast("Erreur en quittant le serveur", "#d9534f");
    }
};

const renameOption = document.getElementById("rename-server-option");
if (renameOption) renameOption.onclick = () => {
    contextMenu.classList.add("hidden");
    document.getElementById("rename-server-input").value = selectedServerName;
    document.getElementById("rename-server-popup").classList.remove("hidden");
};

const cancelRename = document.getElementById("cancel-rename-server");
if (cancelRename) cancelRename.onclick = () => document.getElementById("rename-server-popup").classList.add("hidden");

const confirmRename = document.getElementById("confirm-rename-server");
if (confirmRename) confirmRename.onclick = () => {
    const newName = document.getElementById("rename-server-input").value.trim();
    if (!newName) return alert("Entre un nom valide !");
    fetch(`${API}/servers/${selectedServerId}/rename`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ new_name: newName })
    }).then(res => res.json()).then(data => {
        if (data.error) return alert(data.error);
        document.getElementById("rename-server-popup").classList.add("hidden");
        loadServers();
    });
};

const renameInput = document.getElementById("rename-server-input");
if (renameInput) renameInput.addEventListener("keydown", e => { if (e.key === "Enter") confirmRename.click(); });

// Il faut stocker aussi l'invite_code du serveur sélectionné dans le clic droit
// Modifie le listener du contextmenu pour ajouter ça :

const inviteOption = document.getElementById("invite-server-option");
if (inviteOption) inviteOption.onclick = () => {
    contextMenu.classList.add("hidden");
    document.getElementById("invite-code-display").value = selectedServerInviteCode;
    document.getElementById("invite-server-popup").classList.remove("hidden");
};

const closeInvitePopup = document.getElementById("close-invite-popup");
if (closeInvitePopup) closeInvitePopup.onclick = () => {
    document.getElementById("invite-server-popup").classList.add("hidden");
};

const copyInviteCode = document.getElementById("copy-invite-code");
if (copyInviteCode) copyInviteCode.onclick = () => {
    const input = document.getElementById("invite-code-display");
    input.select();
    navigator.clipboard.writeText(input.value).then(() => {
        showToast("Code copié !");
    });
};

const openCreate = document.getElementById("open-create-server");
const cancelCreate = document.getElementById("cancel-create-server");
const confirmCreate = document.getElementById("confirm-create-server");
const serverNameInput = document.getElementById("server-name-input");

if (openCreate) openCreate.onclick = () => {
    if (!currentUserId) return alert("Connecte-toi pour créer un serveur.");
    document.getElementById("create-server-popup").classList.remove("hidden");
};
if (cancelCreate) cancelCreate.onclick = () => document.getElementById("create-server-popup").classList.add("hidden");
if (confirmCreate) confirmCreate.onclick = () => {
    const name = serverNameInput.value.trim();
    if (!currentUserId) return alert("Connecte-toi d'abord.");
    if (!name) return alert("Entre un nom de serveur !");

    fetch(`${API}/servers/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, owner_id: currentUserId })
    }).then(res => res.json()).then(data => {
        document.getElementById("create-server-popup").classList.add("hidden");
        serverNameInput.value = "";
        loadServers().then(() => navigate(`/server/${data.invite_code}/${toSlug(name)}`));
    });
};
if (serverNameInput) serverNameInput.addEventListener("keydown", e => { if (e.key === "Enter") confirmCreate.click(); });

const openJoin = document.getElementById("open-join-server");
const cancelJoin = document.getElementById("cancel-join-server");
const confirmJoin = document.getElementById("confirm-join-server");
const joinInput = document.getElementById("join-server-input");

if (openJoin) openJoin.onclick = () => {
    if (!currentUserId) return alert("Connecte-toi pour rejoindre un serveur.");
    document.getElementById("join-server-popup").classList.remove("hidden");
};
if (cancelJoin) cancelJoin.onclick = () => document.getElementById("join-server-popup").classList.add("hidden");
if (confirmJoin) confirmJoin.onclick = () => {
    const code = joinInput.value.trim();
    if (!currentUserId) return alert("Connecte-toi d'abord.");
    if (!code) return alert("Entre un code d'invitation !");
    fetch(`${API}/servers/join-by-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invite_code: code, user_id: currentUserId })
    }).then(res => res.json()).then(data => {
        if (data.error) return alert(data.error);
        alert("Tu as rejoint : " + data.server_name);
        document.getElementById("join-server-popup").classList.add("hidden");
        joinInput.value = "";
        navigate(`/server/${data.invite_code}/${toSlug(data.server_name)}`);
    });
};

const sidebar = document.getElementById("sidebar");
const resizer = document.getElementById("sidebar-resizer");
if (sidebar && resizer) {
    const MIN_WIDTH = 60;     // presque une bande d'icônes
    const MAX_MARGIN = 120;   // espace toujours laissé au reste de l'app
    const STORAGE_KEY = "sidebarWidth";
    const maxWidth = () => Math.max(MIN_WIDTH, window.innerWidth - MAX_MARGIN);

    function applyWidth(w) {
        sidebar.style.width = w + "px";
        sidebar.style.minWidth = w + "px";
        sidebar.style.maxWidth = w + "px";
    }
    function resetWidth() {
        ["width", "minWidth", "maxWidth"].forEach(p => sidebar.style[p] = "");
        try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
    }

    // Largeur gardée de la dernière fois
    try {
        const saved = parseInt(localStorage.getItem(STORAGE_KEY), 10);
        if (saved >= MIN_WIDTH && saved <= maxWidth()) applyWidth(saved);
    } catch (e) {}

    let isResizing = false;
    resizer.addEventListener("mousedown", () => {
        isResizing = true;
        document.body.style.cursor = "ew-resize";
        document.body.style.userSelect = "none";
        resizer.classList.add("resizing");
    });
    document.addEventListener("mousemove", (e) => {
        if (!isResizing) return;
        const w = Math.round(e.clientX - sidebar.getBoundingClientRect().left);
        applyWidth(Math.min(Math.max(w, MIN_WIDTH), maxWidth()));
    });
    document.addEventListener("mouseup", () => {
        if (!isResizing) return;
        isResizing = false;
        document.body.style.cursor = "default";
        document.body.style.userSelect = "auto";
        resizer.classList.remove("resizing");
        try { localStorage.setItem(STORAGE_KEY, String(Math.round(sidebar.getBoundingClientRect().width))); } catch (e) {}
    });
    resizer.addEventListener("dblclick", resetWidth);
}

function updateMinWidth() {
    const bubbleSpace = 320 + 20 + 20;
    document.body.style.minWidth = (sidebar.offsetWidth + bubbleSpace) + "px";
}
if (sidebar) {
    updateMinWidth();
    new ResizeObserver(updateMinWidth).observe(sidebar);
}

const plusBtn = document.getElementById("server-plus-btn");
const plusMenu = document.getElementById("server-plus-menu");
if (plusBtn && plusMenu) {
    plusBtn.addEventListener("click", () => plusMenu.classList.toggle("hidden"));
    document.addEventListener("click", (e) => { if (!plusBtn.contains(e.target) && !plusMenu.contains(e.target)) plusMenu.classList.add("hidden"); });
}

const userIcon = document.getElementById("user-icon");
if (userIcon) {
    userIcon.addEventListener("click", (e) => {
        e.stopPropagation();
        userIcon.classList.toggle("active");
    });
    document.addEventListener("click", (e) => {
        if (!userIcon.contains(e.target)) userIcon.classList.remove("active");
    });
}

const loginBtn = document.querySelector(".login-btn");
const signupBtn = document.querySelector(".signup-btn");
if (loginBtn) loginBtn.addEventListener("click", () => document.getElementById("login-modal").style.display = "flex");
if (signupBtn) signupBtn.addEventListener("click", () => document.getElementById("signup-modal").style.display = "flex");

document.querySelectorAll(".close-modal").forEach(btn => {
    btn.addEventListener("click", () => { const m = btn.closest(".modal"); if (m) m.style.display = "none"; });
});
document.querySelectorAll(".modal").forEach(modal => {
    modal.addEventListener("click", (e) => { if (e.target === modal && !window.getSelection().toString()) modal.style.display = "none"; });
});

document.querySelectorAll(".password-wrapper").forEach(wrapper => {
    const input = wrapper.querySelector(".password-field");
    const eyeV = wrapper.querySelector(".eye-visible");
    const eyeH = wrapper.querySelector(".eye-hidden");
    if (eyeV && eyeH && input) {
        eyeV.addEventListener("click", () => { input.type = "text"; eyeV.style.display = "none"; eyeH.style.display = "block"; });
        eyeH.addEventListener("click", () => { input.type = "password"; eyeH.style.display = "none"; eyeV.style.display = "block"; });
    }
});

const signupSubmit = document.getElementById("signup-submit");
if (signupSubmit) {
    signupSubmit.addEventListener("click", async () => {
        const username = document.getElementById("signup-username");
        const password = document.getElementById("signup-password");
        const errorBox = document.getElementById("signup-error");
        errorBox.style.display = "none";

        const response = await fetch(`${API}/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: username.value, password: password.value })
        });
        const data = await response.json();

        if (!response.ok || !data.success) {
            errorBox.textContent = data.error || "Erreur lors de la création du compte";
            errorBox.style.display = "block";
            username.value = ""; password.value = "";
            return;
        }

        currentUserId = String(data.user_id);
        localStorage.setItem("userId", currentUserId);
        updateAuthUI();
        loadUserProfile();
        loadServers();
        document.getElementById("signup-modal").style.display = "none";
        showToast("Compte créé avec succès ! Bienvenue 🎉");
    });

    ["signup-username", "signup-password"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener("input", () => { document.getElementById("signup-error").style.display = "none"; });
    });
}

const loginSubmit = document.getElementById("login-submit");
if (loginSubmit) {
    loginSubmit.addEventListener("click", async () => {
        const username = document.getElementById("login-username");
        const password = document.getElementById("login-password");
        const errorBox = document.getElementById("login-error");
        const modal = document.getElementById("login-modal").querySelector(".modal-content");
        errorBox.style.display = "none";

        try {
            const response = await fetch(`${API}/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username: username.value, password: password.value })
            });
            const data = await response.json().catch(() => ({}));

            if (!response.ok) {
                errorBox.textContent = "Nom d'utilisateur ou mot de passe incorrect";
                errorBox.style.display = "block";
                username.value = ""; password.value = "";
                modal.classList.remove("shake");
                void modal.offsetWidth;
                modal.classList.add("shake");
                return;
            }

            currentUserId = String(data.user_id);
            localStorage.setItem("userId", currentUserId);
            updateAuthUI();
            loadUserProfile();
            loadServers();
            document.getElementById("login-modal").style.display = "none";
            showToast("Connecté avec succès !");
        } catch (err) { console.error("Erreur login:", err); }
    });

    ["login-username", "login-password"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener("input", () => { document.getElementById("login-error").style.display = "none"; });
    });
}

const logoutBtn = document.getElementById("logout-btn");
if (logoutBtn) logoutBtn.addEventListener("click", () => {
    currentUserId = null;
    localStorage.removeItem("userId");
    const userInfo = document.getElementById("user-info");
    if (userInfo) userInfo.textContent = "";
    const serverList = document.getElementById("server-list");
    if (serverList) serverList.innerHTML = "";
    updateAuthUI();

    // FIX : remettre l'avatar par défaut
    const bubbleAvatar = document.getElementById("user-avatar");
    if (bubbleAvatar) bubbleAvatar.src = "/images/default-avatar.png";

    navigate("/");
});

const callLeaveBtn = document.getElementById("call-leave-btn");
if (callLeaveBtn) callLeaveBtn.addEventListener("click", leaveCall);

const chatInput = document.getElementById("chat-input");
const chatSendBtn = document.getElementById("chat-send-btn");
if (chatInput) chatInput.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); } });
if (chatSendBtn) chatSendBtn.addEventListener("click", sendMessage);

const PSEUDO_COLORS = ["#5865f2", "#43b581", "#faa61a", "#e91e63", "#1abc9c", "#9c27b0"];

function openSettings() {
    if (!currentUserId) return;
    showPage("page-settings");
    loadSettingsAccount();
    loadSettingsAppearance();
    loadSettingsAV();
    loadSettingsNotifications();
    loadSettingsCloseBehavior();
    loadGoogleLinkStatus();
}

function closeSettings() { navigate("/"); }

const settingsBtn = document.getElementById("settings-btn");
if (settingsBtn) settingsBtn.addEventListener("click", openSettings);

document.querySelectorAll(".s-tab").forEach(tab => {
    tab.addEventListener("click", () => {
        document.querySelectorAll(".s-tab").forEach(t => t.classList.remove("active"));
        document.querySelectorAll(".s-panel").forEach(p => p.classList.remove("active"));
        tab.classList.add("active");
        const panel = document.querySelector(`.s-panel[data-panel="${tab.dataset.tab}"]`);
        if (panel) panel.classList.add("active");
    });
});

async function loadSettingsAccount() {
    const currentInput = document.getElementById("settings-current-password");
    const newInput = document.getElementById("settings-new-password");

    currentInput.value = "";
    newInput.value = "";
    setTimeout(() => { currentInput.value = ""; newInput.value = ""; }, 100);

    document.getElementById("settings-password-error").style.display = "none";

    try {
        const res = await fetch(`${API}/users/${currentUserId}`);
        const data = await res.json();

        const nameEl = document.getElementById("settings-username");
        const avatarEl = document.getElementById("settings-avatar");
        const createdEl = document.getElementById("settings-created");

        if (nameEl) nameEl.textContent = data.username;
        if (avatarEl) {
            if (data.avatar_url) {
                avatarEl.style.backgroundImage = `url(${data.avatar_url})`;
                avatarEl.textContent = "";
            } else {
                avatarEl.style.backgroundImage = "";
                avatarEl.textContent = (data.username || "?").charAt(0).toUpperCase();
                avatarEl.style.background = stringToColor(data.username || "");
            }
        }
        if (createdEl && data.created_at) {
            const d = new Date(data.created_at);
            createdEl.textContent = "Membre depuis " + d.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
        }

        applyUserAvatar(data.avatar_url);
        currentAvatarDataUrl = data.avatar_url || null;
        currentAvatarOriginalUrl = data.avatar_original || data.avatar_url || null;
    } catch (err) { console.error("Erreur chargement profil paramètres:", err); }
}

function applyUserAvatar(avatarUrl) {
    const bubbleAvatar = document.getElementById("user-avatar");
    if (bubbleAvatar && avatarUrl) bubbleAvatar.src = avatarUrl;
}

const settingsPasswordSubmit = document.getElementById("settings-password-submit");
if (settingsPasswordSubmit) settingsPasswordSubmit.addEventListener("click", async () => {
    const currentInput = document.getElementById("settings-current-password");
    const newInput = document.getElementById("settings-new-password");
    const errorBox = document.getElementById("settings-password-error");
    errorBox.style.display = "none";

    const current_password = currentInput.value;
    const new_password = newInput.value;

    if (!current_password || !new_password) {
        errorBox.textContent = "Remplis les deux champs.";
        errorBox.style.display = "block";
        return;
    }

    try {
        const res = await fetch(`${API}/users/${currentUserId}/password`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ current_password, new_password })
        });
        const data = await res.json();

        if (!res.ok || !data.success) {
            errorBox.textContent = data.error || "Erreur lors de la mise à jour.";
            errorBox.style.display = "block";
            return;
        }

        currentInput.value = "";
        newInput.value = "";
        showToast("Mot de passe mis à jour");
    } catch (err) {
        errorBox.textContent = "Erreur de connexion au serveur.";
        errorBox.style.display = "block";
    }
});

const settingsLogout = document.getElementById("settings-logout");
if (settingsLogout) settingsLogout.addEventListener("click", () => { if (logoutBtn) logoutBtn.click(); });

const settingsDeleteAccount = document.getElementById("settings-delete-account");
if (settingsDeleteAccount) settingsDeleteAccount.addEventListener("click", () => {
    document.getElementById("delete-account-confirm").classList.remove("hidden");
});

const cancelDeleteAccount = document.getElementById("cancel-delete-account");
if (cancelDeleteAccount) cancelDeleteAccount.addEventListener("click", () => {
    document.getElementById("delete-account-confirm").classList.add("hidden");
});

const confirmDeleteAccount = document.getElementById("confirm-delete-account");
if (confirmDeleteAccount) confirmDeleteAccount.addEventListener("click", async () => {
    document.getElementById("delete-account-confirm").classList.add("hidden");

    try {
        const res = await fetch(`${API}/users/${currentUserId}`, { method: "DELETE" });
        const data = await res.json();
        if (!res.ok || !data.success) {
            showToast(data.error || "Erreur lors de la suppression", "#d9534f");
            return;
        }

        currentUserId = null;
        localStorage.removeItem("userId");
        showToast("Compte supprimé");

        setTimeout(() => {
            window.location.href = "/"; // ← force un vrai rechargement vers la page d'accueil
        }, 800);

    } catch (err) {
        showToast("Erreur lors de la suppression", "#d9534f");
    }
});

function loadSettingsAppearance() {
    const row = document.getElementById("settings-color-row");
    if (!row) return;
    row.innerHTML = "";

    const saved = localStorage.getItem("pseudoColor");

    PSEUDO_COLORS.forEach(color => {
        const dot = document.createElement("div");
        dot.className = "color-dot" + (color === saved ? " selected" : "");
        dot.style.background = color;
        dot.onclick = () => {
            localStorage.setItem("pseudoColor", color);
            document.querySelectorAll(".color-dot").forEach(d => d.classList.remove("selected"));
            dot.classList.add("selected");
            showToast("Couleur de pseudo mise à jour");
        };
        row.appendChild(dot);
    });
}

async function loadSettingsAV() {
    const camSelect = document.getElementById("settings-camera-select");
    const micSelect = document.getElementById("settings-mic-select");
    if (!camSelect || !micSelect) return;

    camSelect.innerHTML = `<option>Chargement...</option>`;
    micSelect.innerHTML = `<option>Chargement...</option>`;

    try {
        let devices = await navigator.mediaDevices.enumerateDevices();
        let cams = devices.filter(d => d.kind === "videoinput");
        let mics = devices.filter(d => d.kind === "audioinput");

        const needsPermission = cams.some(c => !c.label) || mics.some(m => !m.label);

        if (needsPermission) {
            const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
            stream.getTracks().forEach(t => t.stop());
            devices = await navigator.mediaDevices.enumerateDevices();
            cams = devices.filter(d => d.kind === "videoinput");
            mics = devices.filter(d => d.kind === "audioinput");
        }

        const savedCam = localStorage.getItem("preferredCameraId");
        const savedMic = localStorage.getItem("preferredMicId");

        camSelect.innerHTML = cams.length
            ? cams.map(c => `<option value="${c.deviceId}" ${c.deviceId === savedCam ? "selected" : ""}>${c.label || "Caméra"}</option>`).join("")
            : `<option>Aucune caméra détectée</option>`;

        micSelect.innerHTML = mics.length
            ? mics.map(m => `<option value="${m.deviceId}" ${m.deviceId === savedMic ? "selected" : ""}>${m.label || "Microphone"}</option>`).join("")
            : `<option>Aucun micro détecté</option>`;

        camSelect.onchange = () => { localStorage.setItem("preferredCameraId", camSelect.value); showToast("Caméra mise à jour"); };
        micSelect.onchange = () => { localStorage.setItem("preferredMicId", micSelect.value); showToast("Microphone mis à jour"); };
    } catch (err) {
        camSelect.innerHTML = `<option>Accès refusé</option>`;
        micSelect.innerHTML = `<option>Accès refusé</option>`;
    }
}

function loadSettingsNotifications() {
    const toggle = document.getElementById("toggle-notifications");
    if (!toggle) return;

    const enabled = localStorage.getItem("notificationsEnabled") !== "false";
    toggle.classList.toggle("on", enabled);

    toggle.onclick = () => {
        const newState = !toggle.classList.contains("on");
        toggle.classList.toggle("on", newState);
        localStorage.setItem("notificationsEnabled", newState);
    };
}

async function loadSettingsCloseBehavior() {
    const row = document.getElementById("close-behavior-row");
    if (!row) return;

    if (!window.electronAPI) {
        row.style.display = "none";
        return;
    }

    row.style.display = "";
    const toggle = document.getElementById("toggle-close-tray");
    const enabled = await window.electronAPI.getCloseToTray();
    toggle.classList.toggle("on", enabled);

    toggle.onclick = async () => {
        const newState = !toggle.classList.contains("on");
        toggle.classList.toggle("on", newState);
        await window.electronAPI.setCloseToTray(newState);
        showToast(newState ? "L'app restera dans la barre système" : "L'app se fermera complètement");
    };
}

// =============================================
// AVATAR — variables (remplace les anciennes déclarations)
// =============================================

const avatarWrapper = document.getElementById("settings-avatar-wrapper");
const avatarInput = document.getElementById("settings-avatar-input");

let currentAvatarDataUrl = null;     // version recadrée (affichage)
let currentAvatarOriginalUrl = null; // photo source complète (pour re-recadrer)

let cropImgNatural = { w: 0, h: 0 };
let cropOffset = { x: 0, y: 0 };
let cropScale = 1;
let cropBaseScale = 1;
let isDraggingCrop = false;
let dragStart = { x: 0, y: 0 };

const cropStage = document.getElementById("crop-stage");
const cropImage = document.getElementById("crop-image");
const cropZoom = document.getElementById("crop-zoom");

function openCropModal(dataUrl) {
    cropImage.src = dataUrl;
    document.getElementById("avatar-crop-modal").style.display = "flex";

    cropImage.onload = () => {
        cropImgNatural.w = cropImage.naturalWidth;
        cropImgNatural.h = cropImage.naturalHeight;
        cropBaseScale = 280 / Math.min(cropImgNatural.w, cropImgNatural.h);
        cropScale = cropBaseScale;
        cropOffset = { x: 0, y: 0 };
        cropZoom.value = 100;
        applyCropTransform();
    };
}

function applyCropTransform() {
    cropImage.style.width = (cropImgNatural.w * cropScale) + "px";
    cropImage.style.height = (cropImgNatural.h * cropScale) + "px";
    cropImage.style.transform = `translate(calc(-50% + ${cropOffset.x}px), calc(-50% + ${cropOffset.y}px))`;
}

function clampCropOffset() {
    const dispW = cropImgNatural.w * cropScale;
    const dispH = cropImgNatural.h * cropScale;
    const maxX = Math.max(0, (dispW - 280) / 2);
    const maxY = Math.max(0, (dispH - 280) / 2);
    cropOffset.x = Math.min(maxX, Math.max(-maxX, cropOffset.x));
    cropOffset.y = Math.min(maxY, Math.max(-maxY, cropOffset.y));
}

if (cropZoom) {
    cropZoom.addEventListener("input", () => {
        const percent = parseInt(cropZoom.value, 10) / 100;
        cropScale = cropBaseScale * percent;
        clampCropOffset();
        applyCropTransform();
    });
}

if (cropStage) {
    cropStage.addEventListener("mousedown", (e) => {
        isDraggingCrop = true;
        cropStage.classList.add("dragging");
        dragStart = { x: e.clientX - cropOffset.x, y: e.clientY - cropOffset.y };
    });
    document.addEventListener("mousemove", (e) => {
        if (!isDraggingCrop) return;
        cropOffset.x = e.clientX - dragStart.x;
        cropOffset.y = e.clientY - dragStart.y;
        clampCropOffset();
        applyCropTransform();
    });
    document.addEventListener("mouseup", () => {
        isDraggingCrop = false;
        cropStage.classList.remove("dragging");
    });
    cropStage.addEventListener("touchstart", (e) => {
        const t = e.touches[0];
        isDraggingCrop = true;
        dragStart = { x: t.clientX - cropOffset.x, y: t.clientY - cropOffset.y };
    });
    document.addEventListener("touchmove", (e) => {
        if (!isDraggingCrop) return;
        const t = e.touches[0];
        cropOffset.x = t.clientX - dragStart.x;
        cropOffset.y = t.clientY - dragStart.y;
        clampCropOffset();
        applyCropTransform();
    });
    document.addEventListener("touchend", () => { isDraggingCrop = false; });
}

const avatarCropCancel = document.getElementById("avatar-crop-cancel");
if (avatarCropCancel) avatarCropCancel.addEventListener("click", () => {
    document.getElementById("avatar-crop-modal").style.display = "none";
});

// FIX : variable pour savoir si on uploade une NOUVELLE photo ou si on re-recadre l'originale existante
let cropIsNewUpload = false;

const avatarCropSave = document.getElementById("avatar-crop-save");
if (avatarCropSave) avatarCropSave.addEventListener("click", async () => {
    const OUTPUT = 200;
    const canvas = document.createElement("canvas");
    canvas.width = OUTPUT;
    canvas.height = OUTPUT;
    const ctx = canvas.getContext("2d");

    const visibleSize = 280;
    const srcCenterX = cropImgNatural.w / 2 - cropOffset.x / cropScale;
    const srcCenterY = cropImgNatural.h / 2 - cropOffset.y / cropScale;
    const srcSize = visibleSize / cropScale;

    ctx.save();
    ctx.beginPath();
    ctx.arc(OUTPUT / 2, OUTPUT / 2, OUTPUT / 2, 0, Math.PI * 2);
    ctx.clip();

    ctx.drawImage(
        cropImage,
        srcCenterX - srcSize / 2, srcCenterY - srcSize / 2, srcSize, srcSize,
        0, 0, OUTPUT, OUTPUT
    );
    ctx.restore();

    const base64 = canvas.toDataURL("image/jpeg", 0.85);

    const body = { avatar_base64: base64 };
    // FIX : envoyer l'original SEULEMENT si c'est un nouvel upload
    if (cropIsNewUpload) {
        body.avatar_original_base64 = currentAvatarOriginalUrl;
    }

    try {
        const res = await fetch(`${API}/users/${currentUserId}/avatar`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
        });
        const data = await res.json();

        if (!res.ok || !data.success) {
            showToast(data.error || "Erreur lors de l'envoi", "#d9534f");
            return;
        }

        const avatarEl = document.getElementById("settings-avatar");
        avatarEl.style.backgroundImage = `url(${base64})`;
        avatarEl.textContent = "";

        applyUserAvatar(base64);
        currentAvatarDataUrl = base64;
        document.getElementById("avatar-crop-modal").style.display = "none";
        showToast("Photo de profil mise à jour");

    } catch (err) {
        console.error("Erreur upload avatar:", err);
        showToast("Erreur lors de l'envoi de l'image", "#d9534f");
    }
});

// =============================================
// MENU CONTEXTUEL AVATAR — Changer / Redimensionner
// =============================================

const avatarMenu = document.getElementById("avatar-menu");
const avatarMenuChange = document.getElementById("avatar-menu-change");
const avatarMenuResize = document.getElementById("avatar-menu-resize");

if (avatarWrapper) {
    avatarWrapper.onclick = (e) => {
        e.stopPropagation();
        const rect = avatarWrapper.getBoundingClientRect();
        avatarMenu.style.top = (rect.bottom + window.scrollY + 6) + "px";
        avatarMenu.style.left = rect.left + "px";
        avatarMenu.classList.toggle("hidden");
    };
    document.addEventListener("click", () => avatarMenu.classList.add("hidden"));
}

if (avatarMenuChange) {
    avatarMenuChange.onclick = () => {
        avatarMenu.classList.add("hidden");
        avatarInput.click();
    };
}

if (avatarMenuResize) {
    avatarMenuResize.onclick = () => {
        avatarMenu.classList.add("hidden");
        // FIX : utilise toujours l'image ORIGINALE complète, pas la version déjà recadrée
        if (!currentAvatarOriginalUrl) {
            showToast("Aucune photo à redimensionner pour le moment", "#faa61a");
            return;
        }
        cropIsNewUpload = false; // on ne renvoie pas l'original, il est déjà en base
        openCropModal(currentAvatarOriginalUrl);
    };
}

// Redimensionne l'image source (sans la rendre carrée) à une taille raisonnable avant stockage
function resizeOriginalToBase64(file, maxDim) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                let { width, height } = img;
                if (width > height && width > maxDim) {
                    height = Math.round(height * (maxDim / width));
                    width = maxDim;
                } else if (height > maxDim) {
                    width = Math.round(width * (maxDim / height));
                    height = maxDim;
                }
                const canvas = document.createElement("canvas");
                canvas.width = width;
                canvas.height = height;
                canvas.getContext("2d").drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL("image/jpeg", 0.85));
            };
            img.onerror = reject;
            img.src = e.target.result;
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

if (avatarInput) {
    avatarInput.onchange = async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        if (!file.type.startsWith("image/")) {
            showToast("Choisis une image valide", "#d9534f");
            return;
        }

        try {
            // FIX : garder l'image source complète (non carrée), juste limitée en taille
            const originalBase64 = await resizeOriginalToBase64(file, 800);
            currentAvatarOriginalUrl = originalBase64;
            cropIsNewUpload = true;
            openCropModal(originalBase64);
        } catch (err) {
            console.error("Erreur traitement image:", err);
            showToast("Erreur lors du traitement de l'image", "#d9534f");
        }

        avatarInput.value = "";
    };
}

// Fonction pour créer un slug à partir d'un nom
function toSlug(name) {
    return name
        .toLowerCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "") // retire les accents
        .replace(/[^a-z0-9]+/g, "-") // remplace les caractères spéciaux par -
        .replace(/^-|-$/g, ""); // retire les tirets au début/fin
}

let serverLoadingCode = null; // code du serveur en cours de chargement

// =====================================================
// CHARGEMENT DES SERVEURS : cache + préchargement
// =====================================================
const serverCache = {};     // code d'invitation -> données complètes du serveur
const serverFetches = {};   // requêtes en cours (évite les doublons)

function fetchServerFull(code) {
    if (!serverFetches[code]) {
        serverFetches[code] = fetch(`${API}/servers/by-code/${code}/full`)
            .then(res => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return res.json();
            })
            .finally(() => { delete serverFetches[code]; });
    }
    return serverFetches[code];
}

// Précharge un serveur dès que la souris passe dessus (avant même le clic)
function prefetchServer(code) {
    if (!code || serverCache[code] || serverFetches[code]) return;
    fetchServerFull(code)
        .then(data => { if (data && !data.error) serverCache[code] = data; })
        .catch(() => {});
}
["mouseover", "pointerdown"].forEach(evt =>
    document.addEventListener(evt, (e) => {
        prefetchServer(e.target.closest?.(".server-item")?.dataset.serverInviteCode);
    }, { passive: true })
);

// Préchargement doux de tous les serveurs peu après le démarrage
window.addEventListener("load", () => setTimeout(() => {
    document.querySelectorAll(".server-item").forEach((el, i) =>
        setTimeout(() => prefetchServer(el.dataset.serverInviteCode), i * 400));
}, 4000));

// À la déconnexion, on vide le cache (il ne doit jamais passer à un autre compte)
document.getElementById("logout-btn")?.addEventListener("click", () => {
    for (const k in serverCache) delete serverCache[k];
});

// Affiche un serveur : "instant" = sans les petites animations d'apparition
function renderServerData(data, inviteCode, instant) {
    const textList = document.getElementById("text-channels");
    const voiceList = document.getElementById("voice-channel-list");

    currentServerId = data.id;

    // Tables userId -> avatar_url / username, utilisées par call.js
    window.memberAvatars = {};
    window.memberNames = {};
    (data.members || []).forEach(m => {
        window.memberAvatars[m.id] = m.avatar_url;
        window.memberNames[m.id] = m.username;
    });

    document.querySelectorAll(".server-item").forEach(el => el.classList.remove("active-server"));
    document.querySelector(`.server-item[data-server-id="${data.id}"]`)?.classList.add("active-server");

    const sidebarName = document.getElementById("server-sidebar-name");
    if (sidebarName) sidebarName.textContent = data.name;

    const reveal = (div, index) => {
        if (instant) { div.classList.add("visible"); return; }
        requestAnimationFrame(() => requestAnimationFrame(() => {
            setTimeout(() => div.classList.add("visible"), index * 25);
        }));
    };

    if (textList) {
        textList.innerHTML = "";
        if (!data.text_channels?.length) {
            textList.innerHTML = `<div style="padding:8px 14px;font-size:0.8rem;color:#888;">Aucun salon</div>`;
        } else {
            data.text_channels.forEach((ch, index) => {
                const div = document.createElement("div");
                div.className = "ch-item";
                div.dataset.channelId = ch.id;
                div.innerHTML = `<span class="ch-icon">#</span>${ch.name}`;
                div.onclick = () => openTextChannel(ch.id, ch.name);
                textList.appendChild(div);
                reveal(div, index);
            });
        }
    }

    if (voiceList) {
        voiceList.innerHTML = "";
        if (!data.voice_channels?.length) {
            voiceList.innerHTML = `<div style="padding:8px 14px;font-size:0.8rem;color:#888;">Aucun salon</div>`;
        } else {
            data.voice_channels.forEach((ch, index) => {
                const div = document.createElement("div");
                div.className = "ch-item";
                div.dataset.channelId = ch.id;
                div.innerHTML = `<span class="ch-icon">🔊</span>${ch.name}`;
                div.onclick = () => openVoiceChannel(ch.id, ch.name);
                voiceList.appendChild(div);
                reveal(div, index);
            });
        }
    }
}

// Remet les surbrillances des salons après un nouvel affichage de la liste
function reapplyChannelHighlights() {
    if (currentChannelId) {
        document.querySelector(`.ch-item[data-channel-id="${currentChannelId}"]`)?.classList.add("active");
    }
    const inCall = document.getElementById("call-panel")?.classList.contains("call-active");
    if (activeVoiceChannelId && inCall) {
        document.querySelector(`.ch-item[data-channel-id="${activeVoiceChannelId}"]`)?.classList.add("active-voice");
    }
}

// Après l'affichage : surbrillances et réouverture du dernier salon
function finishServerLoad(inviteCode) {
    const stillInCall = document.getElementById("call-panel")?.classList.contains("call-active");
    if (activeVoiceChannelId && stillInCall) {
        document.querySelector(`.ch-item[data-channel-id="${activeVoiceChannelId}"]`)?.classList.add("active-voice");
    }

    // Filet de sécurité : la liste des serveurs peut arriver un peu après
    setTimeout(() => {
        document.querySelectorAll(".server-item").forEach(el => el.classList.remove("active-server"));
        document.querySelector(`.server-item[data-server-invite-code="${inviteCode}"]`)?.classList.add("active-server");
    }, 300);

    // Te remet dans le salon vocal (avec le bouton Rejoindre) seulement si tu y étais
    const saved = localStorage.getItem("lastChannel");
    if (saved) {
        const ch = JSON.parse(saved);
        if (ch && ch.type === "voice" && ch.serverCode === inviteCode &&
            !document.getElementById("call-panel").classList.contains("call-active")) {
            setTimeout(() => openVoiceChannel(ch.id, ch.name, false), 0);
            return;
        }
    }

    // Sinon : rouvre le dernier salon textuel de CE serveur
    const last = getLastTextChannels()[inviteCode];
    if (last) {
        setTimeout(() => {
            if (currentServerCode !== inviteCode) return;
            if (document.querySelector(`#text-channels .ch-item[data-channel-id="${last.id}"]`)) {
                openTextChannel(last.id, last.name);
            }
        }, 0);
    }
}

// Met le serveur à jour en arrière-plan ; ne redessine que si quelque chose a changé
function refreshServerInBackground(inviteCode) {
    fetchServerFull(inviteCode).then(fresh => {
        if (!fresh || fresh.error) return;
        const old = serverCache[inviteCode];
        serverCache[inviteCode] = fresh;
        if (currentServerCode !== inviteCode) return;
        if (JSON.stringify(old) === JSON.stringify(fresh)) return;
        renderServerData(fresh, inviteCode, true);
        reapplyChannelHighlights();
    }).catch(() => { /* on garde ce qui est affiché */ });
}

async function loadServerByCode(inviteCode) {
    if (!inviteCode || inviteCode === "undefined") return;   // pas de code : on ne charge rien
    showPage("page-server-view");
    serverLoadingCode = inviteCode;
    let retrying = false;
    setTimeout(() => { if (serverLoadingCode === inviteCode) serverLoadingCode = null; }, 15000); // sécurité

    currentServerCode = inviteCode;
    currentChannelId = null;
    lastMessageUserId = null;
    closeIdleCallPanel();

    // FIX : cacher le call panel sans l'arrêter
    const callPanel = document.getElementById("call-panel");
    if (callPanel && callPanel.classList.contains("call-active")) {
        callPanel.style.display = "none";
        const miniBar = document.getElementById("mini-call-bar");
        const miniName = document.getElementById("mini-call-name");
        if (miniBar) miniBar.classList.remove("hidden");
        if (miniName) miniName.textContent = document.getElementById("call-panel-name").textContent;
        if (typeof updateCallBubble === "function") updateCallBubble();
    }

    const chatPanel = document.getElementById("chat-panel");
    const chatPlaceholder = document.getElementById("chat-placeholder");
    if (chatPanel) chatPanel.classList.remove("active");
    if (chatPlaceholder) chatPlaceholder.style.display = "";

    const textList = document.getElementById("text-channels");
    const cached = serverCache[inviteCode];

    try {
        if (cached) {
            // Affichage immédiat avec ce qu'on a déjà, puis mise à jour discrète
            renderServerData(cached, inviteCode, true);
            finishServerLoad(inviteCode);
            refreshServerInBackground(inviteCode);
        } else {
            const data = await fetchServerFull(inviteCode);
            if (currentServerCode !== inviteCode) return; // tu as changé de serveur entre-temps
            if (!data || data.error) {
                if (textList) textList.innerHTML = `<div style="padding:8px 14px;font-size:0.8rem;color:#f04747;">Erreur de chargement</div>`;
                return;
            }
            serverCache[inviteCode] = data;
            renderServerData(data, inviteCode, false);
            finishServerLoad(inviteCode);
        }
    } catch (err) {
        console.error("Erreur loadServerByCode:", err);
        if (err.message === "HTTP 404") {
            // Le serveur n'existe pas : inutile de réessayer
            if (textList) textList.innerHTML = `<div style="padding:8px 14px;font-size:0.8rem;color:#f04747;">Serveur introuvable</div>`;
            return;
        }
        if (textList) textList.innerHTML = `<div style="padding:8px 14px;font-size:0.8rem;color:#faa61a;">Reconnexion...</div>`;
        retrying = true;
        setTimeout(() => {
            if (currentServerCode === inviteCode) loadServerByCode(inviteCode);
            else if (serverLoadingCode === inviteCode) serverLoadingCode = null;
        }, 2000);
    } finally {
        if (!retrying && serverLoadingCode === inviteCode) serverLoadingCode = null;
    }
}

// =============================================
// ACCÈS RAPIDE
// =============================================

function loadQuickAccess() {
    const list = document.getElementById("quick-access-list");
    if (!list) return;

    const saved = JSON.parse(localStorage.getItem("quickAccess") || "[]");
    list.innerHTML = "";

    // FIX : ajoute/retire une classe selon si la liste est vide
    list.classList.toggle("qa-empty", saved.length === 0);

    saved.forEach((item, index) => {
        const btn = document.createElement("button");
        btn.className = "quick-access-item";
        btn.innerHTML = `
            <span>${item.icon}</span>
            <span style="flex:1;overflow:hidden;text-overflow:ellipsis;">${item.label}</span>
            <span class="qa-remove" data-index="${index}">✕</span>
        `;
        btn.onclick = (e) => {
            if (e.target.classList.contains("qa-remove")) {
                removeQuickAccess(index);
                return;
            }
            handleQuickAccess(item);
        };
        list.appendChild(btn);
    });
}

function handleQuickAccess(item) {
    if (item.type === "settings") {
        openSettings();
        // Aller sur le bon onglet
        setTimeout(() => {
            document.querySelectorAll(".s-tab").forEach(t => t.classList.remove("active"));
            document.querySelectorAll(".s-panel").forEach(p => p.classList.remove("active"));
            const tab = document.querySelector(`.s-tab[data-tab="${item.tab}"]`);
            const panel = document.querySelector(`.s-panel[data-panel="${item.tab}"]`);
            if (tab) tab.classList.add("active");
            if (panel) panel.classList.add("active");
        }, 50);
    } else if (item.type === "channel") {
        navigate(`/server/${item.serverCode}/${item.serverSlug}`);
        setTimeout(() => {
            if (item.channelType === "text") openTextChannel(item.channelId, item.channelName);
            else openVoiceChannel(item.channelId, item.channelName);
        }, 500);
    }
}

function removeQuickAccess(index) {
    const saved = JSON.parse(localStorage.getItem("quickAccess") || "[]");
    saved.splice(index, 1);
    localStorage.setItem("quickAccess", JSON.stringify(saved));
    loadQuickAccess();
}

function addQuickAccess(item) {
    const saved = JSON.parse(localStorage.getItem("quickAccess") || "[]");
    saved.push(item);
    localStorage.setItem("quickAccess", JSON.stringify(saved));
    loadQuickAccess();
}

// Popup pour choisir quoi ajouter
const quickAccessAdd = document.getElementById("quick-access-add");
if (quickAccessAdd) quickAccessAdd.addEventListener("click", () => {
    const options = [
        { label: "⚙️ Mon compte", type: "settings", tab: "account", icon: "⚙️" },
        { label: "🎨 Apparence", type: "settings", tab: "appearance", icon: "🎨" },
        { label: "🎙️ Audio et vidéo", type: "settings", tab: "av", icon: "🎙️" },
        { label: "🔔 Notifications", type: "settings", tab: "notifications", icon: "🔔" },
    ];

    document.querySelectorAll(".ch-item").forEach(el => {
        const channelId = el.dataset.channelId;
        const channelName = el.textContent.trim();
        const isVoice = el.innerHTML.includes("🔊");
        if (channelId) {
            options.push({
                label: `${isVoice ? "🔊" : "#"} ${channelName}`,
                type: "channel",
                channelId,
                channelName,
                channelType: isVoice ? "voice" : "text",
                serverCode: document.querySelector(".server-item.active-server")?.dataset.serverInviteCode || "",
                serverSlug: toSlug(document.getElementById("server-sidebar-name")?.textContent || ""),
                icon: isVoice ? "🔊" : "#"
            });
        }
    });

    const existing = document.getElementById("qa-picker");
    if (existing) { existing.remove(); return; }

    const picker = document.createElement("div");
    picker.id = "qa-picker";
    picker.style.cssText = `
        position: absolute;
        bottom: 120px;
        left: 12px;
        background: #1e1e1e;
        border: 1px solid #333;
        border-radius: 8px;
        padding: 6px 0;
        width: 220px;
        z-index: 9999;
        box-shadow: 0 4px 16px rgba(0,0,0,0.5);
        max-height: 300px;
        overflow-y: auto;
    `;

    options.forEach(opt => {
        const div = document.createElement("div");
        div.style.cssText = "padding:8px 14px;cursor:pointer;font-size:0.85rem;color:white;";
        div.textContent = opt.label;
        div.onmouseenter = () => div.style.background = "#2a2a2a";
        div.onmouseleave = () => div.style.background = "transparent";
        div.onclick = () => {
            addQuickAccess(opt);
            picker.remove();
            showToast(`"${opt.label}" ajouté aux accès rapides`);
        };
        picker.appendChild(div);
    });

    document.getElementById("sidebar").appendChild(picker);
    document.addEventListener("click", (e) => {
        if (!picker.contains(e.target) && e.target !== quickAccessAdd) picker.remove();
    }, { once: true });
});

// Enregistrement du service worker (rend l'app installable)
if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(err => console.log("SW error:", err));
}

// Empêche le zoom avec Ctrl + molette
window.addEventListener("wheel", (e) => {
    if (e.ctrlKey) {
        e.preventDefault();
    }
}, { passive: false });

// Empêche aussi le zoom avec Ctrl + / Ctrl -
window.addEventListener("keydown", (e) => {
    if (e.ctrlKey && (e.key === "+" || e.key === "-" || e.key === "=" || e.key === "0")) {
        e.preventDefault();
    }
});

// =============================================
// CONNEXION AVEC GOOGLE
// =============================================

const GOOGLE_CLIENT_ID = "914676123797-63ib9p3dbuebopb5dbnn8hdv6umsj708.apps.googleusercontent.com";

async function handleGoogleCredential(response) {
    try {
        const res = await fetch(`${API}/auth/google`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ credential: response.credential })
        });
        const data = await res.json();

        if (!res.ok || !data.success) {
            showToast(data.error || "Erreur de connexion Google", "#d9534f");
            return;
        }

        currentUserId = String(data.user_id);
        localStorage.setItem("userId", currentUserId);
        updateAuthUI();
        loadUserProfile();
        loadServers();

        const loginModal = document.getElementById("login-modal");
        const signupModal = document.getElementById("signup-modal");
        if (loginModal) loginModal.style.display = "none";
        if (signupModal) signupModal.style.display = "none";

        showToast("Connecté avec Google !");

    } catch (err) {
        console.error("Erreur Google auth:", err);
        showToast("Erreur de connexion", "#d9534f");
    }
}

function initGoogleButtons() {
    if (!window.google || !window.google.accounts) {
        // Le script Google n'est pas encore chargé, on réessaie dans 200ms
        setTimeout(initGoogleButtons, 200);
        return;
    }

    google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: handleGoogleCredential
    });

    const loginBtnDiv = document.getElementById("google-login-btn");
    const signupBtnDiv = document.getElementById("google-signup-btn");

    if (loginBtnDiv) {
        google.accounts.id.renderButton(loginBtnDiv, {
            theme: "outline",
            size: "large",
            width: 280,
            text: "signin_with"
        });
    }

    if (signupBtnDiv) {
        google.accounts.id.renderButton(signupBtnDiv, {
            theme: "outline",
            size: "large",
            width: 280,
            text: "signup_with"
        });
    }
}

// --- Lier le compte Google (dans les paramètres) ---
async function loadGoogleLinkStatus() {
    const statusEl = document.getElementById("google-link-status");
    const btnContainer = document.getElementById("google-link-btn-container");
    if (!statusEl || !btnContainer) return;

    try {
        const res = await fetch(`${API}/users/${currentUserId}`);
        const data = await res.json();

        btnContainer.innerHTML = "";

        if (data.google_id) {
            statusEl.textContent = "Lié ✅";
            statusEl.style.color = "#43b581";

            // FIX : bouton pour délier
            const unlinkBtn = document.createElement("button");
            unlinkBtn.textContent = "Délier";
            unlinkBtn.className = "special-btn cancel";
            unlinkBtn.style.cssText = "width:auto;padding:6px 14px;font-size:0.85rem;background:#d9534f;";
            unlinkBtn.onclick = async () => {
                // Vérifie d'abord si l'utilisateur a un mot de passe
                const checkRes = await fetch(`${API}/users/${currentUserId}`);
                const checkData = await checkRes.json();

                if (checkData.password_hash === false || !checkData.has_password) {
                    // Pas de mot de passe → afficher la popup d'avertissement
                    document.getElementById("google-unlink-popup").classList.remove("hidden");
                } else {
                    // A déjà un mot de passe → délier directement
                    try {
                        const res = await fetch(`${API}/auth/google/unlink`, {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ user_id: currentUserId })
                        });
                        const data = await res.json();
                        if (!res.ok || !data.success) {
                            showToast(data.error || "Erreur", "#d9534f");
                            return;
                        }
                        showToast("Compte Google délié");
                        loadGoogleLinkStatus();
                    } catch (err) {
                        showToast("Erreur lors de la déliaison", "#d9534f");
                    }
                }
            };
            btnContainer.appendChild(unlinkBtn);

        } else {
            statusEl.textContent = "Non lié";
            statusEl.style.color = "#72767d";

            if (window.google && window.google.accounts) {
                google.accounts.id.renderButton(btnContainer, {
                    theme: "outline",
                    size: "medium",
                    text: "continue_with"
                });

                google.accounts.id.initialize({
                    client_id: GOOGLE_CLIENT_ID,
                    callback: handleGoogleLinkCredential
                });
            }
        }
    } catch (err) {
        console.error("Erreur chargement statut Google:", err);
    }
}

async function handleGoogleLinkCredential(response) {
    try {
        const res = await fetch(`${API}/auth/google/link`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ user_id: currentUserId, credential: response.credential })
        });
        const data = await res.json();

        if (!res.ok || !data.success) {
            showToast(data.error || "Erreur lors de la liaison", "#d9534f");
            return;
        }

        showToast("Compte Google lié avec succès !");
        loadGoogleLinkStatus();

    } catch (err) {
        console.error("Erreur liaison Google:", err);
        showToast("Erreur lors de la liaison", "#d9534f");
    }
}

initGoogleButtons();

// --- Popup avertissement Google unlink ---
const unlinkCancel = document.getElementById("unlink-cancel");
if (unlinkCancel) unlinkCancel.onclick = () => {
    document.getElementById("google-unlink-popup").classList.add("hidden");
};

const unlinkCreatePassword = document.getElementById("unlink-create-password");
if (unlinkCreatePassword) unlinkCreatePassword.onclick = () => {
    document.getElementById("google-unlink-popup").classList.add("hidden");
    document.getElementById("create-password-popup").classList.remove("hidden");
};

const unlinkDeleteAccount = document.getElementById("unlink-delete-account");
if (unlinkDeleteAccount) unlinkDeleteAccount.onclick = async () => {
    const confirmDelete = confirm("Es-tu vraiment sûr de vouloir supprimer ton compte ? Cette action est irréversible.");
    if (!confirmDelete) return;

    try {
        const res = await fetch(`${API}/users/${currentUserId}`, { method: "DELETE" });
        const data = await res.json();
        if (!res.ok || !data.success) {
            showToast(data.error || "Erreur lors de la suppression", "#d9534f");
            return;
        }
        showToast("Compte supprimé");
        currentUserId = null;
        localStorage.removeItem("userId");
        navigate("/");
        setTimeout(() => location.reload(), 500);
    } catch (err) {
        showToast("Erreur lors de la suppression", "#d9534f");
    }
};

// --- Popup créer mot de passe ---
const cancelCreatePassword = document.getElementById("cancel-create-password");
if (cancelCreatePassword) cancelCreatePassword.onclick = () => {
    document.getElementById("create-password-popup").classList.add("hidden");
};

const confirmCreatePassword = document.getElementById("confirm-create-password");
if (confirmCreatePassword) confirmCreatePassword.onclick = async () => {
    const input = document.getElementById("new-account-password");
    const errorBox = document.getElementById("create-password-error");
    errorBox.style.display = "none";

    const password = input.value;
    if (!password) {
        errorBox.textContent = "Entre un mot de passe.";
        errorBox.style.display = "block";
        return;
    }

    try {
        const res = await fetch(`${API}/users/${currentUserId}/create-password`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ new_password: password })
        });
        const data = await res.json();

        if (!res.ok || !data.success) {
            errorBox.textContent = data.error || "Erreur lors de la création";
            errorBox.style.display = "block";
            return;
        }

        input.value = "";
        document.getElementById("create-password-popup").classList.add("hidden");
        showToast("Mot de passe créé ! Tu peux maintenant délier Google en sécurité.");
        loadGoogleLinkStatus();

    } catch (err) {
        errorBox.textContent = "Erreur de connexion";
        errorBox.style.display = "block";
    }
};

// =============================================
// TUTORIEL D'INTRODUCTION — première ouverture seulement
// =============================================

const onboardingSteps = [
    {
        selector: "#sidebar",
        title: "Bienvenue sur LightCall ! 👋",
        text: "Voici ta sidebar — c'est ici que tu retrouves tous tes serveurs et tes messages privés."
    },
    {
        selector: "#server-plus-btn",
        title: "Créer ou rejoindre un serveur",
        text: "Clique sur ce bouton + pour créer ton propre serveur ou rejoindre celui d'un ami avec un code d'invitation."
    },
    {
        selector: "#quick-access",
        title: "Accès rapide",
        text: "Épingle ici tes salons ou paramètres préférés pour y accéder en un clic, n'importe quand."
    },
    {
        selector: "#user-icon",
        title: "Ton profil",
        text: "Clique ici pour te connecter, créer un compte, ou accéder à tes paramètres une fois connecté."
    }
];

let onboardingIndex = 0;

function getOnboardingStorageKey() {
    return "lightcall_onboarding_seen";
}

function shouldShowOnboarding() {
    return !localStorage.getItem(getOnboardingStorageKey());
}

function startOnboarding() {
    onboardingIndex = 0;
    document.getElementById("onboarding-overlay").classList.remove("hidden");
    renderOnboardingStep();
}

function endOnboarding() {
    localStorage.setItem(getOnboardingStorageKey(), "true");
    document.getElementById("onboarding-overlay").classList.add("hidden");
}

function renderOnboardingStep() {
    const step = onboardingSteps[onboardingIndex];
    const spotlight = document.getElementById("onboarding-spotlight");
    const tooltip = document.getElementById("onboarding-tooltip");

    const target = document.querySelector(step.selector);

    if (target) {
        const rect = target.getBoundingClientRect();
        const padding = 8;

        spotlight.style.top = (rect.top - padding) + "px";
        spotlight.style.left = (rect.left - padding) + "px";
        spotlight.style.width = (rect.width + padding * 2) + "px";
        spotlight.style.height = (rect.height + padding * 2) + "px";
        spotlight.classList.remove("no-target");

        let tooltipLeft = rect.right + 20;
        let tooltipTop = rect.top;

        // FIX : si ça dépasse à droite, essaie à gauche de l'élément avant de passer en dessous
        if (tooltipLeft + 300 > window.innerWidth) {
            const leftPosition = rect.left - 360; // 300px de largeur + 20px de marge

            if (leftPosition >= 20) {
                // Il y a de la place à gauche
                tooltipLeft = leftPosition;
                tooltipTop = rect.top - 8;
            } else {
                // Pas de place ni à droite ni à gauche → en dessous
                tooltipLeft = Math.max(20, rect.left);
                tooltipTop = rect.bottom + 16;
            }
        }

        if (tooltipTop + 220 > window.innerHeight) {
            tooltipTop = Math.max(20, window.innerHeight - 240);
        }

        tooltip.style.transform = ""; // reset au cas où on venait du cas "pas d'élément"
        tooltip.style.top = tooltipTop + "px";
        tooltip.style.left = tooltipLeft + "px";
    } else {
        spotlight.style.top = "40%";
        spotlight.style.left = "50%";
        spotlight.style.width = "0px";
        spotlight.style.height = "0px";
        tooltip.style.top = "40%";
        tooltip.style.left = "50%";
        tooltip.style.transform = "translate(-50%, -50%)";
    }

    document.getElementById("onboarding-step-label").textContent = `Étape ${onboardingIndex + 1} / ${onboardingSteps.length}`;
    document.getElementById("onboarding-title").textContent = step.title;
    document.getElementById("onboarding-text").textContent = step.text;

    const prevBtn = document.getElementById("onboarding-prev");
    const nextBtn = document.getElementById("onboarding-next");
    prevBtn.disabled = onboardingIndex === 0;
    nextBtn.textContent = onboardingIndex === onboardingSteps.length - 1 ? "Terminer" : "Suivant →";
}

const onboardingNext = document.getElementById("onboarding-next");
if (onboardingNext) onboardingNext.addEventListener("click", () => {
    if (onboardingIndex < onboardingSteps.length - 1) {
        onboardingIndex++;
        renderOnboardingStep();
    } else {
        endOnboarding();
    }
});

const onboardingPrev = document.getElementById("onboarding-prev");
if (onboardingPrev) onboardingPrev.addEventListener("click", () => {
    if (onboardingIndex > 0) {
        onboardingIndex--;
        renderOnboardingStep();
    }
});

const onboardingSkip = document.getElementById("onboarding-skip");
if (onboardingSkip) onboardingSkip.addEventListener("click", endOnboarding);

// Recalcule la position au redimensionnement de la fenêtre
window.addEventListener("resize", () => {
    const overlay = document.getElementById("onboarding-overlay");
    if (overlay && !overlay.classList.contains("hidden")) {
        renderOnboardingStep();
    }
});

// FIX : lance le tutoriel automatiquement à la toute première ouverture seulement
if (shouldShowOnboarding()) {
    setTimeout(startOnboarding, 600); // petit délai pour laisser l'UI se charger
}

// =============================================
// BANNIÈRE DÉVELOPPEMENT
// =============================================

document.body.classList.add("has-dev-banner");

const devBannerClose = document.getElementById("dev-banner-close");
if (devBannerClose) devBannerClose.addEventListener("click", () => {
    document.getElementById("dev-banner").classList.add("hidden");
    document.body.classList.remove("has-dev-banner");
    if (typeof window.adjustBubbleTopForBanner === "function") window.adjustBubbleTopForBanner();
});

// =============================================
// SÉLECTEUR D'EMOJI
// =============================================

const EMOJI_CATEGORIES = {
    smileys: ["😀","😂","😍","😎","🤔","😢","😡","😱","😅","😭","🥳","🤯","😏","😳","🫡","😤","🙄","🤡","😴","👀"],
    gestures: ["👍","👎","🙏","👏","🤝","✌️","🤞","👊","🫶","🙌","💪","👋","🤙","☝️","👌"],
    objects: ["🔥","💯","❤️","🎉","💀","⚡","💡","🎮","🎵","📷","💻","🚀","⭐","🎁","💰"],
    symbols: ["✅","❌","⭐","💢","‼️","❓","💤","🔔","🚫","⚠️","♻️","🔁"]
};

// FIX : catégorie "Tous" générée automatiquement
EMOJI_CATEGORIES.all = [
    ...EMOJI_CATEGORIES.smileys,
    ...EMOJI_CATEGORIES.gestures,
    ...EMOJI_CATEGORIES.objects,
    ...EMOJI_CATEGORIES.symbols
];

let currentEmojiCategory = "all";

function buildEmojiPicker() {
    renderEmojiGrid(currentEmojiCategory);

    document.querySelectorAll(".emoji-tab").forEach(tab => {
        tab.onclick = () => {
            document.querySelectorAll(".emoji-tab").forEach(t => t.classList.remove("active"));
            tab.classList.add("active");
            currentEmojiCategory = tab.dataset.cat;
            renderEmojiGrid(currentEmojiCategory);
        };
    });
}

function renderEmojiGrid(category) {
    const grid = document.getElementById("emoji-grid");
    grid.innerHTML = "";
    EMOJI_CATEGORIES[category].forEach(emoji => {
        const btn = document.createElement("button");
        btn.className = "emoji-item";
        btn.textContent = emoji;
        btn.onclick = () => {
            const input = document.getElementById("chat-input");
            input.value += emoji;
            input.focus();
        };
        grid.appendChild(btn);
    });
}

const emojiBtn = document.getElementById("emoji-btn");
const emojiPicker = document.getElementById("emoji-picker");

if (emojiBtn) emojiBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    buildEmojiPicker();

    const rect = emojiBtn.getBoundingClientRect();
    emojiPicker.style.left = rect.left + "px";
    emojiPicker.style.bottom = (window.innerHeight - rect.top + 20) + "px";

    emojiPicker.classList.toggle("hidden");
});

document.addEventListener("click", (e) => {
    if (emojiPicker && !emojiPicker.contains(e.target) && !emojiBtn.contains(e.target)) {
        emojiPicker.classList.add("hidden");
    }
});

function isEmojiOnlyMessage(text) {
    const trimmed = text.trim();
    if (!trimmed) return false;
    const emojiPattern = /^[\p{Extended_Pictographic}\u200d\ufe0f\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}\s]+$/u;
    return emojiPattern.test(trimmed);
}

function countEmojis(text) {
    if (typeof Intl !== "undefined" && Intl.Segmenter) {
        const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
        return [...segmenter.segment(text.trim())].length;
    }
    return [...text.trim()].length;
}

function formatMessageTime(dateStr) {
    const date = new Date(dateStr);
    const now = new Date();

    const isToday = date.toDateString() === now.toDateString();

    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const isYesterday = date.toDateString() === yesterday.toDateString();

    const timeStr = date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

    if (isToday) return timeStr;
    if (isYesterday) return `Hier à ${timeStr}`;

    const dateStr2 = date.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
    return `${dateStr2} à ${timeStr}`;
}

// =============================================
// BLOQUER LE CLIC DROIT PARTOUT SAUF SUR LES SERVEURS
// =============================================

document.addEventListener("contextmenu", (e) => {
    const serverItem = e.target.closest(".server-item");
    if (!serverItem) {
        e.preventDefault();
    }
});

// =============================================
// PARTAGE D'ÉCRAN PERSONNALISÉ (Electron uniquement)
// =============================================

if (window.electronAPI && window.electronAPI.onOpenScreenPicker) {
    let allSources = [];
    let currentTab = "window";

    const renderScreenSources = () => {
        const grid = document.getElementById("screen-sources-grid");
        const popup = document.getElementById("screen-share-popup");
        grid.innerHTML = "";

        document.querySelectorAll(".screen-tab").forEach(t =>
            t.classList.toggle("active", t.dataset.tab === currentTab)
        );

        const list = allSources.filter(s => s.id.startsWith(currentTab + ":"));
        if (!list.length) {
            grid.innerHTML = `<p class="screen-empty">Rien à afficher ici</p>`;
            return;
        }

        list.forEach(source => {
            const div = document.createElement("div");
            div.className = "screen-source-item";

            const img = document.createElement("img");
            img.src = source.thumbnail;
            img.alt = "";

            const label = document.createElement("span");
            label.textContent = source.name;

            div.appendChild(img);
            div.appendChild(label);
            div.onclick = () => {
                window.electronAPI.selectScreenSource(source.id);
                popup.classList.add("hidden");
            };
            grid.appendChild(div);
        });
    };

    document.querySelectorAll(".screen-tab").forEach(tab => {
        tab.addEventListener("click", () => {
            currentTab = tab.dataset.tab;
            renderScreenSources();
        });
    });

    window.electronAPI.onOpenScreenPicker(async () => {
        const grid = document.getElementById("screen-sources-grid");
        const popup = document.getElementById("screen-share-popup");
        grid.innerHTML = `<p class="screen-empty">Chargement...</p>`;
        popup.classList.remove("hidden");

        allSources = await window.electronAPI.getScreenSources();
        // Onglet "Applications" par défaut (comme Discord), sauf s'il n'y en a aucune
        currentTab = allSources.some(s => s.id.startsWith("window:")) ? "window" : "screen";
        renderScreenSources();
    });

    const cancelScreenShare = document.getElementById("cancel-screen-share");
    if (cancelScreenShare) cancelScreenShare.onclick = () => {
        window.electronAPI.selectScreenSource(null);
        document.getElementById("screen-share-popup").classList.add("hidden");
    };
}

// --- Créer un salon (texte ou vocal) depuis les boutons "+" de la sidebar ---
const addTextChannelBtn = document.getElementById("add-text-channel-btn");
const addVoiceChannelBtn = document.getElementById("add-voice-channel-btn");
const createChannelPopup = document.getElementById("create-channel-popup");
const createChannelNameInput = document.getElementById("create-channel-name");
const createChannelError = document.getElementById("create-channel-error");
const confirmCreateChannelBtn = document.getElementById("confirm-create-channel");
const cancelCreateChannelBtn = document.getElementById("cancel-create-channel");
let pendingChannelType = "text";

function openCreateChannelPopup(type) {
    pendingChannelType = type;
    document.getElementById("create-channel-title").textContent =
        type === "voice" ? "Créer un salon vocal" : "Créer un salon texte";
    createChannelNameInput.value = "";
    createChannelError.style.display = "none";
    createChannelPopup.classList.remove("hidden");
    setTimeout(() => createChannelNameInput.focus(), 50);
}

if (addTextChannelBtn) addTextChannelBtn.addEventListener("click", () => openCreateChannelPopup("text"));
if (addVoiceChannelBtn) addVoiceChannelBtn.addEventListener("click", () => openCreateChannelPopup("voice"));

if (cancelCreateChannelBtn) {
    cancelCreateChannelBtn.addEventListener("click", () => createChannelPopup.classList.add("hidden"));
}

if (confirmCreateChannelBtn) {
    confirmCreateChannelBtn.addEventListener("click", async () => {
        const name = createChannelNameInput.value.trim();
        if (!name) {
            createChannelError.textContent = "Le nom du salon est requis.";
            createChannelError.style.display = "block";
            return;
        }

        try {
            const res = await fetch(`${API}/servers/${currentServerId}/channels`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name, type: pendingChannelType })
            });
            const data = await res.json();

            if (!res.ok || !data.success) {
                createChannelError.textContent = data.error || "Erreur lors de la création du salon.";
                createChannelError.style.display = "block";
                return;
            }

            createChannelPopup.classList.add("hidden");
            loadServer(currentServerId);
            showToast(`Salon "${name}" créé`);
        } catch (err) {
            console.error("Erreur création salon:", err);
            createChannelError.textContent = "Erreur réseau, réessaie.";
            createChannelError.style.display = "block";
        }
    });
}

if (createChannelNameInput) {
    createChannelNameInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") confirmCreateChannelBtn.click();
    });
}

// --- Bulle vidéo flottante (appel en arrière-plan) ---

function getContainerUserId(container) {
    if (!container) return null;
    return container.id.replace("video_container_", "").replace("screen_container_", "");
}

let lastBubbleSourceId = null;

function pickBubbleSource() {
    // Garde la même source tant qu'elle reste valide (jamais la bulle elle-même)
    if (lastBubbleSourceId && lastBubbleSourceId !== "bubble-video-container") {
        const current = document.getElementById(lastBubbleSourceId);
        if (current && current.classList.contains("video-container") && !current.classList.contains("cam-off")) {
            const otherSpeaking = document.querySelector(".video-container.speaking:not(.cam-off):not(#bubble-video-container)");
            if (current.classList.contains("speaking") || !otherSpeaking) return current;
        }
    }

    // 1. Caméra de quelqu'un qui parle actuellement
    const speaking = document.querySelector(".video-container.speaking:not(.cam-off):not(#bubble-video-container)");
    if (speaking) { lastBubbleSourceId = speaking.id; return speaking; }

    // 2. N'importe quelle caméra ouverte
    const anyCam = document.querySelector(".video-container:not(.cam-off):not(#bubble-video-container)");
    if (anyCam) { lastBubbleSourceId = anyCam.id; return anyCam; }

    // 3. Un partage d'écran, seulement si aucune caméra n'est disponible
    const share = document.querySelector("[id^='screen_container_']");
    if (share) { lastBubbleSourceId = share.id; return share; }

    lastBubbleSourceId = null;
    return null;
}

let bubbleMinimized = false;

function updateCallBubble() {
    const bubble = document.getElementById("call-video-bubble");
    const miniBar = document.getElementById("mini-call-bar");
    const callPanel = document.getElementById("call-panel");
    const restoreBtn = document.getElementById("bubble-restore-btn");
    if (!bubble || !callPanel) return;

    const inBackgroundCall = callPanel.classList.contains("call-active") && callPanel.style.display === "none";

    if (!inBackgroundCall) {
        bubbleMinimized = false;   // on revient à l'appel ou on le quitte : on repart à zéro
        bubble.classList.add("hidden");
        if (restoreBtn) restoreBtn.classList.add("hidden");
        return;
    }

    const source = pickBubbleSource();

    if (!source) {
        if (restoreBtn) restoreBtn.classList.add("hidden");
        // Appel audio seulement : on garde le mini-call-bar texte, pas de bulle vidéo
        bubble.classList.add("hidden");
        if (miniBar) miniBar.classList.remove("hidden");
        return;
    }

    // Une source vidéo existe : la bulle remplace le mini-call-bar texte
    if (miniBar) miniBar.classList.add("hidden");

    // Bulle cachée par l'utilisateur : on affiche seulement le petit bouton pour la rouvrir
    if (bubbleMinimized) {
        bubble.classList.add("hidden");
        if (restoreBtn) restoreBtn.classList.remove("hidden");
        return;
    }
    if (restoreBtn) restoreBtn.classList.add("hidden");

    const sourceVideo = source.querySelector("video");
    const bubbleVideo = document.getElementById("bubble-video");
    if (sourceVideo && bubbleVideo && bubbleVideo.srcObject !== sourceVideo.srcObject) {
        bubbleVideo.srcObject = sourceVideo.srcObject;
    }

    const userId = getContainerUserId(source);
    const isScreen = source.id.startsWith("screen_container_");
    const isLocal = userId === localStorage.getItem("userId");

    // FIX : contour vert quand la personne affichée dans la bulle parle (jamais pour un partage d'écran)
    const bubbleContainer = document.getElementById("bubble-video-container");
    if (bubbleContainer) {
        bubbleContainer.classList.toggle("speaking", !isScreen && source.classList.contains("speaking"));
    }

    const name = (window.memberNames && window.memberNames[userId]) || "?";
    const nameLabel = document.getElementById("bubble-name");
    if (nameLabel) nameLabel.textContent = isScreen ? `🖥️ ${name}` : name;

    // FIX : ta propre caméra doit être muette (sinon tu t'entends) et inversée (miroir)
    // FIX : toujours muet — l'audio est déjà joué par la tuile vidéo d'origine, même en arrière-plan
    bubbleVideo.muted = true;
    bubbleVideo.style.transform = (isLocal && !isScreen) ? "scaleX(-1)" : "none";

    const bubbleMuteBtn = document.getElementById("bubble-mute");
    if (bubbleMuteBtn && typeof micEnabled !== "undefined") {
        bubbleMuteBtn.classList.toggle("muted", !micEnabled);
    }

    bubble.classList.remove("hidden");
}

let bubbleInterval = setInterval(updateCallBubble, 1000);

// Réagit tout de suite quand quelqu'un commence/arrête de parler (ou coupe sa caméra),
// au lieu d'attendre le prochain tick de l'intervalle
(function watchSpeakingForBubble() {
    const videosEl = document.getElementById("videos");
    if (!videosEl) return;

    new MutationObserver(() => {
        updateCallBubble();
    }).observe(videosEl, {
        attributes: true,
        attributeFilter: ["class"],
        subtree: true
    });
})();

updateCallBubble();

// Boutons de la bulle
const bubbleExpandBtn = document.getElementById("bubble-expand");
const bubbleMuteBtn = document.getElementById("bubble-mute");
const bubbleLeaveBtn = document.getElementById("bubble-leave");

if (bubbleExpandBtn) {
    bubbleExpandBtn.addEventListener("click", () => {
        document.getElementById("call-video-bubble")?.classList.add("hidden");
        document.getElementById("mini-call-return")?.click();
    });
}

if (bubbleMuteBtn) {
    bubbleMuteBtn.addEventListener("click", () => {
        if (typeof toggleMic === "function") toggleMic();
        if (typeof micEnabled !== "undefined") bubbleMuteBtn.classList.toggle("muted", !micEnabled);
    });
}

if (bubbleLeaveBtn) {
    bubbleLeaveBtn.addEventListener("click", () => {
        leaveCall();
        document.getElementById("call-video-bubble")?.classList.add("hidden");
    });
}

// --- Drag & snap de la bulle d'appel vers le coin le plus proche (avec effet "swing") ---
// Remplace la version précédente de ce bloc dans script.js

(function setupBubbleDrag() {
    const bubble = document.getElementById("call-video-bubble");
    if (!bubble) return;

    let dragging = false;
    let startX, startY, startLeft, startTop;
    let bubbleWidth, bubbleHeight;
    let gestureStartTime = 0;
    let gestureStartX = 0;
    let gestureStartY = 0;

    function getTopMargin() {
        return document.body.classList.contains("has-dev-banner") ? 48 : 16;
    }

    // Vitesse moyenne sur TOUT le geste (du clic jusqu'à maintenant), pas juste la fin.
    // Plus robuste qu'une fenêtre récente : capte un vrai swing même si la main ralentit
    // juste avant de lâcher, et dilue les petits mouvements parasites de fin de geste.
    function getGestureVelocity(endX, endY) {
        const dt = performance.now() - gestureStartTime;
        if (dt <= 0) return { vx: 0, vy: 0 };
        return {
            vx: (endX - gestureStartX) / dt, // px/ms
            vy: (endY - gestureStartY) / dt
        };
    }

    function snapToCorner(endX, endY) {
        const rect = bubble.getBoundingClientRect();
        const { vx, vy } = getGestureVelocity(endX, endY);
        const speed = Math.hypot(vx, vy);

        // Par défaut : position où la bulle a été lâchée
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        let goRight = centerX > window.innerWidth / 2;
        let goBottom = centerY > window.innerHeight / 2;

        const FLICK_THRESHOLD = 0.5; // px/ms — vitesse moyenne pour considérer qu'il y a eu un "swing"
        const AXIS_THRESHOLD = 0.3;  // px/ms — vitesse minimale SUR UN AXE pour que cet axe suive le mouvement

        if (speed > FLICK_THRESHOLD) {
            if (Math.abs(vx) > AXIS_THRESHOLD) goRight = vx > 0;
            if (Math.abs(vy) > AXIS_THRESHOLD) goBottom = vy > 0;
        }

        const margin = 16;
        const targetLeft = goRight ? (window.innerWidth - rect.width - margin) : margin;
        const targetTop = goBottom ? (window.innerHeight - rect.height - margin) : getTopMargin();

        // FIX : retenir dans quel coin la bulle est ancrée (utilisé par la poignée de redimensionnement)
        bubble.dataset.corner = (goBottom ? "bottom" : "top") + "-" + (goRight ? "right" : "left");

        bubble.style.transition = "left 0.25s ease, top 0.25s ease";
        bubble.style.left = targetLeft + "px";
        bubble.style.top = targetTop + "px";

        setTimeout(() => { bubble.style.transition = ""; }, 260);
    }

    // Coin par défaut au chargement (avant le premier drag), doit correspondre à la position CSS initiale
    if (!bubble.dataset.corner) bubble.dataset.corner = "top-right";

    bubble.addEventListener("pointerdown", (e) => {
        if (e.target.closest("button")) return;

        dragging = true;
        bubble.setPointerCapture(e.pointerId);
        bubble.style.transition = "none";
        bubble.classList.add("dragging");

        const rect = bubble.getBoundingClientRect();
        bubbleWidth = rect.width;
        bubbleHeight = rect.height;

        bubble.style.left = rect.left + "px";
        bubble.style.top = rect.top + "px";
        bubble.style.right = "auto";

        startX = e.clientX;
        startY = e.clientY;
        startLeft = rect.left;
        startTop = rect.top;

        gestureStartTime = performance.now();
        gestureStartX = e.clientX;
        gestureStartY = e.clientY;
    });

    bubble.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;

        // On empêche la bulle de sortir de la fenêtre (et de passer sous la bannière de dev) pendant le drag
        const maxLeft = window.innerWidth - bubbleWidth;
        const maxTop = window.innerHeight - bubbleHeight;
        const minTop = getTopMargin();
        const newLeft = Math.min(Math.max(startLeft + dx, 0), maxLeft);
        const newTop = Math.min(Math.max(startTop + dy, minTop), maxTop);

        bubble.style.left = newLeft + "px";
        bubble.style.top = newTop + "px";
    });

    bubble.addEventListener("pointerup", (e) => {
        if (!dragging) return;
        dragging = false;
        bubble.classList.remove("dragging");
        bubble.releasePointerCapture(e.pointerId);
        snapToCorner(e.clientX, e.clientY);
    });
})();

// --- Redimensionnement de la bulle d'appel (poignée à l'opposé du coin ancré) ---
(function setupBubbleResize() {
    const bubble = document.getElementById("call-video-bubble");
    const handle = document.getElementById("bubble-resize-handle");
    if (!bubble || !handle) return;

    const MIN_WIDTH = 160;
    const MAX_WIDTH = Infinity;   // plus de limite fixe : seule la fenêtre limite la taille

    let resizing = false;
    let startX;
    let startWidth, startHeight, startLeft, startTop;
    let controlsHeight = 0;

    function getTopMargin() {
        return document.body.classList.contains("has-dev-banner") ? 48 : 16;
    }

    handle.addEventListener("pointerdown", (e) => {
        e.stopPropagation(); // ne pas déclencher le déplacement de la bulle en même temps
        resizing = true;
        handle.setPointerCapture(e.pointerId);
        bubble.style.transition = "none";

        const rect = bubble.getBoundingClientRect();
        startWidth = rect.width;
        startHeight = rect.height;
        startLeft = rect.left;
        startTop = rect.top;

        // Hauteur fixe des contrôles = hauteur totale - hauteur vidéo (ratio 16:9 basé sur la largeur)
        const videoHeight = startWidth * 9 / 16;
        controlsHeight = startHeight - videoHeight;

        startX = e.clientX;
    });

    handle.addEventListener("pointermove", (e) => {
        if (!resizing) return;

        const corner = bubble.dataset.corner || "top-right";
        const anchorRight = corner.endsWith("right");    // coin ancré à droite → poignée à gauche → drag horizontal inversé
        const anchorBottom = corner.startsWith("bottom"); // coin ancré en bas → poignée en haut

        const dx = e.clientX - startX;
        // Si le coin ancré est à droite, la poignée est à gauche : la tirer vers la gauche (dx < 0) agrandit.
        // Si le coin ancré est à gauche, la poignée est à droite : la tirer vers la droite (dx > 0) agrandit.
        let newWidth = anchorRight ? (startWidth - dx) : (startWidth + dx);

        newWidth = Math.min(Math.max(newWidth, MIN_WIDTH), MAX_WIDTH);

        // Ne pas dépasser les limites de la fenêtre côté horizontal, selon le coin ancré
        if (anchorRight) {
            const anchorRightX = startLeft + startWidth; // bord droit fixe
            newWidth = Math.min(newWidth, anchorRightX); // left = anchorRightX - newWidth doit rester >= 0
        } else {
            const maxWidthByRight = window.innerWidth - startLeft - 8; // right = left + newWidth doit rester dans la fenêtre
            newWidth = Math.min(newWidth, maxWidthByRight);
        }

        let newHeight = newWidth * 9 / 16 + controlsHeight;

        // Ne pas dépasser les limites de la fenêtre côté vertical, selon le coin ancré
        const topMargin = getTopMargin();
        if (anchorBottom) {
            const anchorBottomY = startTop + startHeight; // bord bas fixe
            const maxHeightByTop = anchorBottomY - topMargin; // top = anchorBottomY - newHeight doit rester >= topMargin
            if (newHeight > maxHeightByTop) {
                newHeight = maxHeightByTop;
                newWidth = Math.min(newWidth, (newHeight - controlsHeight) * 16 / 9);
                newHeight = newWidth * 9 / 16 + controlsHeight;
            }
        } else {
            const maxHeightByBottom = window.innerHeight - startTop - 8;
            if (newHeight > maxHeightByBottom) {
                newHeight = maxHeightByBottom;
                newWidth = Math.min(newWidth, (newHeight - controlsHeight) * 16 / 9);
                newHeight = newWidth * 9 / 16 + controlsHeight;
            }
        }

        // Position : garder le coin ancré fixe, faire bouger seulement le bord opposé (où est la poignée)
        const newLeft = anchorRight ? (startLeft + startWidth - newWidth) : startLeft;
        const newTop = anchorBottom ? (startTop + startHeight - newHeight) : startTop;

        bubble.style.width = newWidth + "px";
        bubble.style.left = newLeft + "px";
        bubble.style.top = newTop + "px";
        bubble.style.right = "auto";
    });

    handle.addEventListener("pointerup", (e) => {
        if (!resizing) return;
        resizing = false;
        handle.releasePointerCapture(e.pointerId);
        bubble.style.transition = "";
    });
})();

// --- Ajuste la bulle d'appel si elle est en haut quand la bannière de dev se ferme ---
// À ajouter dans script.js, après le bloc setupBubbleDrag

function adjustBubbleTopForBanner() {
    const bubble = document.getElementById("call-video-bubble");
    if (!bubble || !bubble.style.top) return; // jamais déplacée : la CSS gère déjà ça automatiquement

    const currentTop = parseFloat(bubble.style.top);
    const topWithBanner = 48;
    const topWithoutBanner = 16;

    // Si la bulle est collée en haut (avec la marge "bannière présente"), on l'ajuste vers le haut
    if (Math.abs(currentTop - topWithBanner) < 2) {
        bubble.style.transition = "top 0.25s ease";
        bubble.style.top = topWithoutBanner + "px";
        setTimeout(() => { bubble.style.transition = ""; }, 260);
    }
}

window.adjustBubbleTopForBanner = adjustBubbleTopForBanner;

// --- Bandeau "Nouvelle version disponible" ---
(function watchForNewVersion() {
    const src = document.querySelector('script[src*="script.js"]')?.getAttribute("src") || "";
    const current = src.match(/\?v=(\d+)/)?.[1];
    if (!current) return;
    let shown = false;

    function showUpdateBanner() {
        if (document.getElementById("update-pill")) return;

        const pill = document.createElement("button");
        pill.id = "update-pill";
        pill.type = "button";
        pill.title = "Une nouvelle version de LightCall est disponible";
        pill.innerHTML = `
            <span class="update-dot"></span>
            <span class="update-label">Mise à jour</span>
            <span class="update-action">Recharger</span>`;

        let armed = false;
        pill.addEventListener("click", () => {
            const inCall = document.getElementById("call-panel")?.classList.contains("call-active");
            // En appel : un premier clic prévient, un deuxième clic recharge
            if (inCall && !armed) {
                armed = true;
                pill.classList.add("armed");
                pill.querySelector(".update-action").textContent = "Coupera l'appel, recliquer pour confirmer";
                setTimeout(() => {
                    armed = false;
                    pill.classList.remove("armed");
                    pill.querySelector(".update-action").textContent = "Recharger";
                }, 4000);
                return;
            }
            location.reload();
        });

        // Dans la même zone que la bulle de compte, pour avoir les mêmes repères qu'elle
        const host = document.getElementById("user-icon")?.parentElement || document.body;
        host.appendChild(pill);
    }

    async function check() {
        if (shown || document.hidden) return;
        try {
            // "?_=" + l'heure : force une vraie requête, même si le service worker a une copie en cache
            const res = await fetch("/?_=" + Date.now(), { cache: "no-store" });
            if (!res.ok) return;
            const html = await res.text();
            const latest = html.match(/script\.js\?v=(\d+)/)?.[1];
            if (latest && latest !== current) { shown = true; showUpdateBanner(); }
        } catch (e) { /* hors ligne : on réessaiera */ }
    }

    setTimeout(check, 5000);            // première vérification peu après le démarrage
    setInterval(check, 20 * 1000);      // puis toutes les 20 secondes
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
})();

// --- Plein écran de l'appel (style Discord) ---
(function setupCallFullscreen() {
    const panel = document.getElementById("call-panel");
    const btn = document.getElementById("fullscreenBtn");
    const videos = document.getElementById("videos");
    if (!panel || !btn || !videos) return;

    const hasVideoToShow = () =>
        !!videos.querySelector(".video-container:not(.cam-off), [id^='screen_container_']");

    // Affiche le bouton seulement s'il y a une caméra ou un partage à voir
    function refresh() {
        panel.classList.toggle("is-sharing", !!document.getElementById("screen_container_" + localStorage.getItem("userId")));
        // Le bouton est dispo dès qu'on est dans un appel affiché à l'écran
        const inCall = panel.classList.contains("call-active");
        const visible = panel.style.display !== "none";
        const available = inCall && visible;
        btn.classList.toggle("hidden", !available);
        if (!available && document.fullscreenElement === panel) document.exitFullscreen();
    }

    new MutationObserver(refresh).observe(videos, {
        childList: true, subtree: true, attributes: true, attributeFilter: ["class"]
    });
    new MutationObserver(refresh).observe(panel, {
        attributes: true, attributeFilter: ["class", "style"]
    });

    btn.addEventListener("click", () => {
        if (document.fullscreenElement === panel) document.exitFullscreen();
        else panel.requestFullscreen().catch(e => console.error("Plein écran refusé:", e));
    });

    // Double-clic sur les vidéos = même chose que le bouton
    videos.addEventListener("dblclick", () => {
        if (!btn.classList.contains("hidden")) btn.click();
    });

    // Cache les contrôles après 2,5 s sans bouger la souris (en plein écran seulement)
    let hideTimer = null;
    function wake() {
        panel.classList.remove("controls-hidden");
        clearTimeout(hideTimer);
        if (document.fullscreenElement === panel) {
            hideTimer = setTimeout(() => panel.classList.add("controls-hidden"), 2500);
        }
    }
    panel.addEventListener("mousemove", wake);

    document.addEventListener("fullscreenchange", () => {
        btn.title = document.fullscreenElement === panel ? "Quitter le plein écran" : "Plein écran";
        wake();
    });
})();

// --- Icônes des boutons d'appel : état synchronisé avec la vidéo locale ---
(function setupCallControlIcons() {
    const videos = document.getElementById("videos");
    const micBtn = document.getElementById("toggleMicBtn");
    const camBtn = document.getElementById("toggleCamBtn");
    const shareBtn = document.getElementById("shareBtn");
    if (!videos || !micBtn || !camBtn || !shareBtn) return;

    function sync() {
        const userId = localStorage.getItem("userId");
        const mine = document.getElementById("video_container_" + userId);
        const sharing = !!document.getElementById("screen_container_" + userId);

        micBtn.classList.toggle("off", !!mine && mine.classList.contains("mic-off"));
        camBtn.classList.toggle("off", !mine || mine.classList.contains("cam-off"));
        shareBtn.classList.toggle("live", sharing);
        shareBtn.title = sharing ? "Arrêter le partage" : "Partager l'écran";
    }

    new MutationObserver(sync).observe(videos, {
        childList: true, subtree: true, attributes: true, attributeFilter: ["class"]
    });
    sync();
})();

// --- Mode focus : avec 2 bulles, un clic agrandit l'une et écrase l'autre ---
(function setupVideoFocus() {
    const videos = document.getElementById("videos");
    if (!videos) return;

    const SHAPES = {
        wide:   { strip: "260px", ratio: "16 / 9" },
        square: { strip: "190px", ratio: "1 / 1" }
    };
    function getShape() {
        let name = "wide";
        try { name = localStorage.getItem("squashShape") || "wide"; } catch (e) {}
        return SHAPES[name] ? name : "wide";
    }
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let focused = null;
    let clickTimer = null;

    function getTiles() {
        return [...videos.children].filter(el =>
            el.id && (el.id.startsWith("video_container_") || el.id.startsWith("screen_container_"))
        );
    }

    function applyLayout(tiles, target) {
        const shapeName = getShape();
        const shape = SHAPES[shapeName];
        tiles.forEach(t => {
            t.classList.toggle("is-squashed", !!target && t !== target);
        });
        videos.classList.toggle("focus-mode", !!target);
        videos.classList.toggle("squash-square", shapeName === "square");
        videos.style.setProperty("--squash-ratio", shape.ratio);
        if (target) {
            const first = tiles[0] === target;
            videos.style.gridTemplateColumns = first
                ? "minmax(0, 1fr) var(--squash-strip)"
                : "var(--squash-strip) minmax(0, 1fr)";
            videos.style.gridTemplateRows = "minmax(0, 1fr)";
        } else {
            videos.style.gridTemplateColumns = "";
            videos.style.gridTemplateRows = "";
        }
    }

    // Technique FLIP : on mesure avant/après, puis on anime la différence
    function setFocus(target) {
        const tiles = getTiles();
        const before = new Map(tiles.map(t => [t, t.getBoundingClientRect()]));
        focused = target;
        applyLayout(tiles, target);
        if (reduceMotion) return;

        tiles.forEach(t => {
            const a = before.get(t);
            const b = t.getBoundingClientRect();
            if (!a.width || !a.height || !b.width || !b.height) return;
            const dx = a.left - b.left;
            const dy = a.top - b.top;
            const sx = a.width / b.width;
            const sy = a.height / b.height;
            const squashed = t.classList.contains("is-squashed");
            t.animate(
                [
                    { transformOrigin: "top left", transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
                    { transformOrigin: "top left", transform: "none" }
                ],
                {
                    duration: squashed ? 650 : 500,
                    // la bulle écrasée rebondit un peu, l'autre arrive en douceur
                    easing: squashed ? "cubic-bezier(.3, 1.6, .5, 1)" : "cubic-bezier(.22, 1, .36, 1)"
                }
            );
        });
    }

    function refresh() {
        const tiles = getTiles();
        const can = tiles.length === 2;
        videos.classList.toggle("can-focus", can);
        // Si le nombre de bulles change, on remet tout à plat
        if (!can || (focused && !tiles.includes(focused))) {
            focused = null;
            applyLayout(tiles, null);
        }
    }

    videos.addEventListener("click", (e) => {
        const tile = e.target.closest(".video-container");
        if (!tile || !videos.classList.contains("can-focus")) return;
        // petit délai pour ne pas se battre avec le double-clic (plein écran)
        clearTimeout(clickTimer);
        clickTimer = setTimeout(() => {
            if (!getTiles().includes(tile)) return;
            setFocus(focused === tile ? null : tile);
        }, 220);
    });

    videos.addEventListener("dblclick", () => clearTimeout(clickTimer));

    new MutationObserver(refresh).observe(videos, { childList: true });
    refresh();
})();

// --- Écran "Mise à jour en cours" quand le serveur ne répond pas ---
(function watchServerAvailability() {
    let overlay = null;
    let pollTimer = null;

    function showOverlay() {
        if (overlay) return;
        overlay = document.createElement("div");
        overlay.id = "server-wait-overlay";
        overlay.innerHTML = `
            <div class="server-wait-box">
                <div class="server-wait-spinner"></div>
                <h2>Mise à jour en cours…</h2>
                <p>LightCall démarre ou se met à jour. Ça prend généralement moins d'une minute.</p>
            </div>`;
        document.body.appendChild(overlay);
    }

    async function ping(timeoutMs) {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
            const res = await fetch(`${API}/health`, { signal: ctrl.signal, cache: "no-store" });
            return res.ok;
        } catch (e) {
            return false;
        } finally {
            clearTimeout(t);
        }
    }

    function startPolling() {
        showOverlay();
        if (pollTimer) return;
        pollTimer = setInterval(async () => {
            if (await ping(5000)) {
                clearInterval(pollTimer);
                pollTimer = null;
                location.reload(); // le serveur est de retour : on repart propre
            }
        }, 3000);
    }

    // Vérification au chargement, sans bloquer l'app
    (async () => {
        if (navigator.onLine === false) return; // pas d'internet : ce n'est pas le serveur
        const ok = await ping(4000);
        if (!ok) startPolling();
    })();
})();

// --- Fond de la page vocale : 3 taches de lumière qui changent de place à chaque apparition du bouton Rejoindre ---
(function setupRandomCallSpots() {
    const panel = document.getElementById("call-panel");
    if (!panel) return;

    // Zone visible (en % de la couche de fond) : on garde les taches à l'intérieur
    const MIN = 22, MAX = 78;
    const MIN_DIST = 46;         // distance minimale entre deux taches (en % de la hauteur)
    const MIN_FROM_CENTER = 16;  // évite de mettre une tache pile derrière le bouton

    function rand(min, max) { return min + Math.random() * (max - min); }

    function pickSpots() {
        const aspect = (panel.clientWidth && panel.clientHeight) ? panel.clientWidth / panel.clientHeight : 1.6;
        const dist = (a, b) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);

        for (let attempt = 0; attempt < 80; attempt++) {
            const spots = [];
            let ok = true;
            for (let i = 0; i < 3 && ok; i++) {
                let placed = false;
                for (let t = 0; t < 40 && !placed; t++) {
                    const s = { x: rand(MIN, MAX), y: rand(MIN, MAX) };
                    const farFromOthers = spots.every(o => dist(s, o) >= MIN_DIST);
                    const farFromCenter = dist(s, { x: 50, y: 50 }) >= MIN_FROM_CENTER;
                    if (farFromOthers && farFromCenter) { spots.push(s); placed = true; }
                }
                if (!placed) ok = false;
            }
            if (ok) return spots;
        }
        // Secours : positions bien réparties
        return [{ x: 24, y: 32 }, { x: 76, y: 68 }, { x: 72, y: 22 }];
    }

    function randomizeSpots() {
        pickSpots().forEach((s, i) => {
            panel.style.setProperty(`--spot${i + 1}-x`, s.x.toFixed(1) + "%");
            panel.style.setProperty(`--spot${i + 1}-y`, s.y.toFixed(1) + "%");
        });
    }

    // Nouveau placement chaque fois que la page "pas connecté" apparaît
    const isIdle = () => panel.classList.contains("active") && !panel.classList.contains("call-active");
    let wasIdle = false;
    new MutationObserver(() => {
        const idle = isIdle();
        if (idle && !wasIdle) randomizeSpots();
        wasIdle = idle;
    }).observe(panel, { attributes: true, attributeFilter: ["class"] });
})();

// --- Cacher la bulle d'appel / la rouvrir avec le bouton en bas à droite ---
(function setupBubbleMinimize() {
    const bubble = document.getElementById("call-video-bubble");
    if (!bubble) return;

    // Bouton "cacher" : sur la bulle, du côté où elle est collée
    const hideBtn = document.createElement("button");
    hideBtn.id = "bubble-hide-btn";
    hideBtn.title = "Cacher l'appel";
    hideBtn.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/>
            <line x1="1" y1="1" x2="23" y2="23"/>
        </svg>`;
    hideBtn.addEventListener("pointerdown", (e) => e.stopPropagation()); // ne pas déclencher le déplacement
    hideBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        bubbleMinimized = true;
        updateCallBubble();
    });
    bubble.appendChild(hideBtn);

    // Bouton rond en bas à droite pour rouvrir la bulle
    const restoreBtn = document.createElement("button");
    restoreBtn.id = "bubble-restore-btn";
    restoreBtn.className = "hidden";
    restoreBtn.title = "Afficher l'appel";
    restoreBtn.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polygon points="23 7 16 12 23 17 23 7"/>
            <rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>
        </svg>
        <span class="live-dot"></span>`;
    restoreBtn.addEventListener("click", () => {
        bubbleMinimized = false;
        updateCallBubble();
    });
    document.body.appendChild(restoreBtn);
})();

// --- Un salon déjà ouvert n'est plus cliquable ---
document.addEventListener("click", (e) => {
    const item = e.target.closest(".ch-item");
    if (!item) return;
    if (e.target.closest("button, a, input, [role='button']")) return; // garde les petits boutons du salon

    const panel = document.getElementById("call-panel");
    const viewingCall = !!panel && panel.classList.contains("active") && panel.style.display !== "none";

    // Salon texte ouvert, ou salon vocal dont la page est affichée
    const alreadyOpen = item.classList.contains("active")
        || (item.classList.contains("active-voice") && viewingCall);

    if (alreadyOpen) {
        e.preventDefault();
        e.stopImmediatePropagation(); // les autres clics de ce salon ne se déclenchent pas
    }
}, true); // "true" = passe

// --- Le serveur déjà ouvert (ou en cours de chargement) n'est plus cliquable ---
document.addEventListener("click", (e) => {
    const item = e.target.closest(".server-item");
    if (!item) return;

    // En cours de chargement : on ignore les clics en plus
    if (serverLoadingCode && item.dataset.serverInviteCode === serverLoadingCode) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
    }

    if (!item.classList.contains("active-server")) return;

    // On ne bloque que si la page du serveur est vraiment affichée
    const page = document.getElementById("page-server-view");
    if (!page || page.getClientRects().length === 0) return;

    e.preventDefault();
    e.stopImmediatePropagation();
}, true);

// --- Verrou de navigation : pendant qu'un serveur ou un salon charge, on ne peut pas en ouvrir un autre ---
(function setupNavigationLock() {
    let busy = 0;

    function lock() {
        busy++;
        document.body.classList.add("nav-locked");
    }
    function unlock() {
        busy = Math.max(0, busy - 1);
        if (!busy) document.body.classList.remove("nav-locked");
    }
    // Verrou court, posé tout de suite au clic (avant même que le chargement démarre)
    function holdLock(ms) {
        lock();
        setTimeout(unlock, ms);
    }

    // Entoure une fonction : tant qu'elle n'a pas fini de charger, le verrou reste actif
    function wrap(name) {
        const original = window[name];
        if (typeof original !== "function") return;
        window[name] = function (...args) {
            const result = original.apply(this, args);
            if (result && typeof result.then === "function") {
                lock();
                let released = false;
                const release = () => { if (!released) { released = true; unlock(); } };
                setTimeout(release, 8000);          // sécurité : jamais bloqué plus de 8 s
                result.then(release, release);
            }
            return result;
        };
    }
    ["loadServerByCode", "loadServer", "openTextChannel", "openVoiceChannel"].forEach(wrap);

    document.addEventListener("click", (e) => {
        // Déjà en chargement : les clics sur les serveurs et les salons sont ignorés
        if (document.body.classList.contains("nav-locked")) {
            if (e.target.closest(".server-item, .ch-item")) {
                e.preventDefault();
                e.stopImmediatePropagation();
            }
            return;
        }
        // Premier clic sur un serveur : on verrouille immédiatement
        if (e.target.closest(".server-item")) holdLock(400);
    }, true);
})();

// --- Les boutons de l'appel disparaissent quand la souris sort de LightCall ---
(function setupHideControlsOnLeave() {
    const root = document.documentElement;
    root.addEventListener("mouseleave", () => document.body.classList.add("mouse-outside"));
    root.addEventListener("mouseenter", () => document.body.classList.remove("mouse-outside"));
    // sécurité : si la souris bouge dans la fenêtre, les boutons sont forcément visibles
    document.addEventListener("mousemove", () => {
        if (document.body.classList.contains("mouse-outside")) document.body.classList.remove("mouse-outside");
    }, { passive: true });
})();

// --- Barre des salons ajustable (comme celle de gauche) ---
(function setupChannelSidebarResize() {
    const sidebar = document.getElementById("server-channel-sidebar");
    if (!sidebar) return;

    const MIN_WIDTH = 60;
    const MAX_MARGIN = 120; // espace toujours laissé au chat à droite
    const maxWidth = () => Math.max(MIN_WIDTH, window.innerWidth - sidebar.getBoundingClientRect().left - MAX_MARGIN);
    const STORAGE_KEY = "channelSidebarWidth";

    if (getComputedStyle(sidebar).position === "static") sidebar.style.position = "relative";

    function applyWidth(w) {
        sidebar.style.width = w + "px";
        sidebar.style.minWidth = w + "px";
        sidebar.style.maxWidth = w + "px";
        sidebar.style.flex = "0 0 " + w + "px";
    }
    function resetWidth() {
        ["width", "minWidth", "maxWidth", "flex"].forEach(p => sidebar.style[p] = "");
        try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
    }

    // Largeur gardée de la dernière fois
    try {
        const saved = parseInt(localStorage.getItem(STORAGE_KEY), 10);
        if (saved >= MIN_WIDTH && saved <= maxWidth()) applyWidth(saved);
    } catch (e) {}

    // Poignée sur le bord droit
    const resizer = document.createElement("div");
    resizer.id = "channel-sidebar-resizer";
    resizer.title = "Glisser pour ajuster (double-clic : taille d'origine)";
    sidebar.appendChild(resizer);

    let resizing = false;

    resizer.addEventListener("pointerdown", (e) => {
        resizing = true;
        resizer.setPointerCapture(e.pointerId);
        document.body.style.cursor = "ew-resize";
        document.body.style.userSelect = "none";
        resizer.classList.add("resizing");
    });

    resizer.addEventListener("pointermove", (e) => {
        if (!resizing) return;
        const w = Math.round(e.clientX - sidebar.getBoundingClientRect().left);
        applyWidth(Math.min(Math.max(w, MIN_WIDTH), maxWidth()));
    });

    function stop(e) {
        if (!resizing) return;
        resizing = false;
        try { resizer.releasePointerCapture(e.pointerId); } catch (err) {}
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        resizer.classList.remove("resizing");
        const w = Math.round(sidebar.getBoundingClientRect().width);
        try { localStorage.setItem(STORAGE_KEY, String(w)); } catch (err) {}
    }
    resizer.addEventListener("pointerup", stop);
    resizer.addEventListener("pointercancel", stop);

    resizer.addEventListener("dblclick", resetWidth);
})();

// --- Accès rapide : bulle qui s'agrandit ---
(function setupQuickAccessBubble() {
    const bubble = document.getElementById("quick-access");
    if (!bubble) return;

    // La bulle est positionnée par rapport à la barre de gauche
    const host = bubble.parentElement;
    if (host && getComputedStyle(host).position === "static") host.style.position = "relative";

    bubble.setAttribute("role", "button");
    bubble.setAttribute("aria-expanded", "false");
    bubble.tabIndex = 0;

    // Icône (éclair) ancrée dans le coin bas-gauche de la bulle
    const icon = document.createElement("span");
    icon.className = "qa-bubble-icon";
    icon.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><path d="M13 2 4.5 13.5H11L10 22l8.5-11.5H12L13 2z"/></svg>';
    bubble.appendChild(icon);
    // Petite bulle "+" en haut à gauche (pour ajouter un accès rapide, branchée plus tard)
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "qa-add-bubble";
    addBtn.title = "Ajouter un accès rapide";
    addBtn.setAttribute("aria-label", "Ajouter un accès rapide");
    addBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
    bubble.appendChild(addBtn);

    // ---- Liste des options (visible quand la bulle est en mode "picking") ----
    const svg = (inner) => '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>';
    const ICONS = {
        settings: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
        server: svg('<rect x="2" y="3" width="20" height="8" rx="2"/><rect x="2" y="13" width="20" height="8" rx="2"/><path d="M6 7h.01M6 17h.01"/>'),
        chat: svg('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>'),
        text: svg('<path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16"/>'),
        voice: svg('<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/>'),
        chev: svg('<path d="m9 6 6 6-6 6"/>')
    };

    Object.assign(ICONS, {
        account: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>'),
        appearance: svg('<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.9 1.5-1.9-.3-1 .4-2.1 1.5-2.1H17a4 4 0 0 0 4-4c0-5-4-10-9-10z"/><circle cx="7.5" cy="11" r="1" fill="currentColor"/><circle cx="10.5" cy="7" r="1" fill="currentColor"/><circle cx="15" cy="7.5" r="1" fill="currentColor"/>'),
        av: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
        notifications: svg('<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4l2-2z"/><path d="M10 21a2 2 0 0 0 4 0"/>')
    });

    const pickerTitle = document.createElement("span");
    pickerTitle.className = "qa-picker-title";
    pickerTitle.textContent = "Ajouter un accès rapide";
    bubble.appendChild(pickerTitle);

    // Bouton pour fermer la bulle (coin en haut à droite)
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "qa-close-bubble";
    closeBtn.title = "Fermer";
    closeBtn.setAttribute("aria-label", "Fermer l'accès rapide");
    closeBtn.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
    closeBtn.addEventListener("click", () => setOpen(false));
    bubble.appendChild(closeBtn);

    const view = document.createElement("div");
    view.className = "qa-picker-view";
    bubble.appendChild(view);

    function buildPicker() {
        view.innerHTML = "";
        view.classList.remove("drilled");
        bubble.classList.remove("qa-deep");

        // Tes serveurs, dans l'ordre où ils sont affichés à gauche
        const servers = [];
        const seenCodes = new Set();
        document.querySelectorAll(".server-item").forEach(el => {
            const code = el.dataset.serverInviteCode;
            const name = (el.textContent || "").replace(/\s+/g, " ").trim();
            if (!code || !name || seenCodes.has(code)) return;
            seenCodes.add(code);
            servers.push({ code, name });
        });
        const currentCode = document.querySelector(".server-item.active-server")?.dataset.serverInviteCode || "";
        const slugOf = (n) => (typeof toSlug === "function" ? toSlug(n) : "");
        const clean = (n) => String(n || "").replace(/^[#\s]+/, "").replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, "").trim();

        const rows = [];
        let sublist = null;
        let serverLevel = 0;     // 0 = niveau 1, 1 = liste des serveurs, 2 = salons d'un serveur
        let token = 0;           // annule un chargement si tu reviens en arrière

        function addShortcut(data) {
            const kind = data.type === "channel" ? (data.channelType === "voice" ? "voice" : "text")
                : data.type === "dm" ? "chat"
                    : data.type === "settings" ? (data.tab || "settings")
                        : data.type;                       // server
            try {
                const kinds = JSON.parse(localStorage.getItem("qaKinds") || "{}");
                kinds[data.label] = kind;
                localStorage.setItem("qaKinds", JSON.stringify(kinds));
            } catch (e) {}
            try {
                const chosen = JSON.parse(localStorage.getItem("qaChosen") || "[]");
                const key = kind + "|" + data.label;
                if (!chosen.includes(key)) chosen.push(key);
                localStorage.setItem("qaChosen", JSON.stringify(chosen));

                const meta = JSON.parse(localStorage.getItem("qaMeta") || "{}");
                meta[key] = {
                    type: data.type,
                    channelId: data.channelId || null,
                    channelType: data.channelType || null,
                    serverCode: data.serverCode || null
                };
                localStorage.setItem("qaMeta", JSON.stringify(meta));
            } catch (e) {}

            if (typeof addQuickAccess === "function") addQuickAccess(data);
            if (typeof showToast === "function") showToast('"' + data.label + '" ajouté aux accès rapides');
            setPicking(false);
        }

        // Une ligne (niveau 1 et sous-listes)
        function makeRow({ title, sub, svgKey, disabled, chevron, index, onClick, extraClass }) {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "qa-option" + (disabled ? " disabled" : "") + (extraClass ? " " + extraClass : "");
            b.style.setProperty("--i", index);
            b.innerHTML = ICONS[svgKey];

            const text = document.createElement("span");
            text.className = "qa-text";
            const t = document.createElement("span");
            t.className = "qa-label";
            t.textContent = title;           // textContent : pas d'injection HTML via un nom
            const s = document.createElement("span");
            s.className = "qa-sub";
            s.textContent = sub;
            text.append(t, s);
            b.appendChild(text);

            if (chevron) {
                const c = document.createElement("span");
                c.className = "qa-chev";
                c.innerHTML = ICONS.chev;
                b.appendChild(c);
            }
            b.addEventListener("click", () => { if (!disabled) onClick(b); });
            return b;
        }

        function makeHint(text) {
            const d = document.createElement("div");
            d.className = "qa-hint";
            d.textContent = text;
            return d;
        }
        function makeSection(text) {
            const d = document.createElement("div");
            d.className = "qa-section-title";
            d.textContent = text;
            return d;
        }

        // Remplace la sous-liste : l'ancienne s'efface sur place, la nouvelle arrive
        function swapSublist(elements) {
            const old = sublist;
            if (old) {
                old.style.position = "absolute";
                old.style.top = old.offsetTop + "px";
                old.style.left = old.offsetLeft + "px";
                old.style.width = old.offsetWidth + "px";
                old.style.pointerEvents = "none";
                old.classList.remove("show");
                setTimeout(() => old.remove(), 250);
            }
            sublist = document.createElement("div");
            sublist.className = "qa-sublist";
            elements.forEach(el => sublist.appendChild(el));
            view.appendChild(sublist);
            void sublist.offsetWidth;        // force le départ "caché" avant l'animation
            sublist.classList.add("show");
        }

        function setHeaderSub(text) {
            const el = rows[1] && rows[1].querySelector(".qa-sub");
            if (el) el.textContent = text;
        }

        // Passage au niveau 2 : l'option cliquée monte, les autres se replient
        function enterLevel(row, makeItems) {
            view.classList.add("drilled");
            bubble.classList.add("qa-deep");
            rows.forEach(r => r.classList.toggle("qa-away", r !== row));
            row.classList.add("qa-chosen");
            swapSublist(makeItems());
        }

        function leaveLevel(row) {
            token++;
            serverLevel = 0;
            setHeaderSub(servers.length ? "Tous tes serveurs" : "Aucun serveur");
            view.classList.remove("drilled");
            bubble.classList.remove("qa-deep");
            row.classList.remove("qa-chosen");
            rows.forEach(r => r.classList.remove("qa-away"));
            if (sublist) {
                const s = sublist;
                sublist = null;
                s.classList.remove("show");
                setTimeout(() => s.remove(), 250);
            }
        }

        // ---- Réglages ----
        function settingsItems() {
            const list = [
                { label: "Mon compte", sub: "Profil et sécurité", tab: "account", icon: "⚙️" },
                { label: "Apparence", sub: "Thème et affichage", tab: "appearance", icon: "🎨" },
                { label: "Audio et vidéo", sub: "Micro, caméra, haut-parleurs", tab: "av", icon: "🎙️" },
                { label: "Notifications", sub: "Sons et alertes", tab: "notifications", icon: "🔔" }
            ];
            return [makeHint("Choisis la page des réglages à ajouter. Un clic sur sa bulle l'ouvrira directement.")].concat(
                list.map((o, i) => makeRow({
                    title: o.label, sub: o.sub, svgKey: o.tab, index: i + 1,
                    onClick: () => addShortcut({ label: o.label, type: "settings", tab: o.tab, icon: o.icon })
                }))
            );
        }

        // ---- Serveurs : liste de tous les serveurs ----
        function serverListItems() {
            token++;
            serverLevel = 1;
            setHeaderSub("Retour");
            const out = [makeHint("Choisis un serveur. Ensuite tu pourras ajouter le serveur lui-même ou un de ses salons.")];
            if (!servers.length) out.push(makeHint("Aucun serveur trouvé."));
            servers.forEach((s, i) => out.push(makeRow({
                title: s.name,
                sub: s.code === currentCode ? "Serveur ouvert · voir les salons" : "Voir les salons",
                svgKey: "server", chevron: true, index: i + 1,
                onClick: () => showServer(s)
            })));
            return out;
        }

        // ---- Serveurs : le serveur choisi + tous ses salons ----
        async function showServer(s) {
            const my = ++token;
            serverLevel = 2;
            setHeaderSub("Retour aux serveurs");
            swapSublist([makeHint("Chargement des salons…")]);

            let data = null;
            try { data = typeof fetchServerFull === "function" ? await fetchServerFull(s.code) : null; } catch (e) {}
            if (my !== token) return;       // tu es revenu en arrière pendant le chargement
            if (!data) {
                swapSublist([makeHint("Impossible de charger les salons de ce serveur. Réessaie dans un instant.")]);
                return;
            }

            const serverName = data.name || s.name;
            const out = [makeHint("Clique sur le serveur pour l'ajouter lui-même, ou sur un salon. Le titre « Serveur » en haut te ramène en arrière.")];
            let i = 1;

            out.push(makeRow({
                title: serverName, sub: "Le serveur en tant que tel", svgKey: "server", index: i++,
                extraClass: "qa-server-head",
                onClick: () => addShortcut({
                    label: serverName, type: "server", serverCode: s.code, serverName,
                    serverSlug: slugOf(serverName), icon: "🖥️"
                })
            }));

            const addChannels = (title, list, isVoice) => {
                if (!list || !list.length) return;
                out.push(makeSection(title));
                list.forEach(ch => {
                    const name = clean(ch.name);
                    out.push(makeRow({
                        title: name, sub: isVoice ? "Salon vocal" : "Salon textuel",
                        svgKey: isVoice ? "voice" : "text", index: i++,
                        onClick: () => addShortcut({
                            label: "[" + serverName + "] " + name, type: "channel",
                            channelId: ch.id, channelName: name, channelType: isVoice ? "voice" : "text",
                            serverCode: s.code, serverSlug: slugOf(serverName), icon: isVoice ? "🔊" : "#"
                        })
                    }));
                });
            };
            addChannels("Salons textuels", data.text_channels, false);
            addChannels("Salons vocaux", data.voice_channels, true);
            if (out.length === 2) out.push(makeHint("Ce serveur n'a pas encore de salon."));

            swapSublist(out);
        }

        // ---- Niveau 1 ----
        rows.push(makeRow({
            title: "Réglages", sub: "Compte, apparence, audio…", svgKey: "settings", index: 0, chevron: true,
            onClick: (row) => row.classList.contains("qa-chosen") ? leaveLevel(row) : enterLevel(row, settingsItems)
        }));
        rows.push(makeRow({
            title: "Serveur", sub: servers.length ? "Tous tes serveurs" : "Aucun serveur", svgKey: "server",
            index: 1, disabled: !servers.length, chevron: true,
            onClick: (row) => {
                if (!row.classList.contains("qa-chosen")) return enterLevel(row, serverListItems);
                if (serverLevel === 2) { swapSublist(serverListItems()); return; }   // retour à la liste des serveurs
                leaveLevel(row);                                                     // retour aux trois options
            }
        }));
        rows.push(makeRow({
            title: "Messages privés", sub: "Tes conversations", svgKey: "chat", index: 2,
            onClick: () => addShortcut({ label: "Messages privés", type: "dm", icon: "💬" })
        }));
        rows.forEach(r => view.appendChild(r));
    }

    function setPicking(on) {
        if (on) buildPicker(); else bubble.classList.remove("qa-deep");
        bubble.classList.toggle("picking", on);
    }

    addBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        setPicking(!bubble.classList.contains("picking"));
    });

    // Étincelles + éclair qui "s'électrocute" à l'ouverture
    function zap() {
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

        icon.classList.remove("zap");
        bubble.classList.remove("zap-flash");
        void icon.offsetWidth; // relance l'animation si on reclique vite
        icon.classList.add("zap");
        bubble.classList.add("zap-flash");

        // Les étincelles vivent dans la barre (pas dans la bulle) pour ne pas être coupées
        const hostRect = host.getBoundingClientRect();
        const iconRect = icon.getBoundingClientRect();
        const layer = document.createElement("div");
        layer.className = "qa-sparks";
        layer.style.left = (iconRect.left - hostRect.left + iconRect.width / 2) + "px";
        layer.style.top = (iconRect.top - hostRect.top + iconRect.height / 2) + "px";
        host.appendChild(layer);

        const COUNT = 10;
        const colors = ["#ffffff", "#ffd27a", "#ff9a3c", "#ff6a8d"];
        for (let i = 0; i < COUNT; i++) {
            const angle = (Math.PI * 2 / COUNT) * i + (Math.random() - 0.5) * 0.7;
            const dist = 26 + Math.random() * 18;
            const len = 9 + Math.random() * 8;
            const s = document.createElement("span");
            s.className = "qa-spark";
            s.style.setProperty("--dx", Math.cos(angle) * dist + "px");
            s.style.setProperty("--dy", Math.sin(angle) * dist + "px");
            s.style.setProperty("--rot", (angle * 180 / Math.PI) + "deg");
            s.style.color = colors[Math.floor(Math.random() * colors.length)];
            s.style.animationDelay = Math.random() * 120 + "ms";
            s.innerHTML = '<svg viewBox="0 0 20 8" width="' + len + '" height="8" aria-hidden="true"><polyline points="0,4 5,1 9,7 14,1 20,4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
            layer.appendChild(s);
        }
        setTimeout(() => layer.remove(), 900);
    }

    function setOpen(open) {
        if (open && !bubble.classList.contains("open")) zap();
        if (!open) bubble.classList.remove("picking");
        bubble.classList.toggle("open", open);
        bubble.setAttribute("aria-expanded", String(open));
    }

    // Clic sur la bulle : ouvre. Une fois ouverte, seul un clic sur l'éclair la referme.
    bubble.addEventListener("click", (e) => {
        if (e.target !== bubble) return;
        if (!bubble.classList.contains("open")) { setOpen(true); return; }
        const r = icon.getBoundingClientRect();
        if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
            setOpen(false);
        }
    });

    bubble.addEventListener("keydown", (e) => {
        if (e.target === bubble && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            setOpen(!bubble.classList.contains("open"));
        }
        if (e.key === "Escape") setOpen(false);
    });

    // Clic ailleurs : referme
    document.addEventListener("pointerdown", (e) => {
        if (!bubble.contains(e.target)) setOpen(false);
    }, true);

    // ---- Bulles de raccourcis (copie de #quick-access-list, qui reste caché) ----
    ICONS.bolt = svg('<path d="M13 2 4.5 13.5H11L10 22l8.5-11.5H12L13 2z"/>');

    const itemsBox = document.createElement("div");
    itemsBox.className = "qa-items";
    const emptyHint = document.createElement("div");
    emptyHint.className = "qa-empty-hint";
    emptyHint.textContent = "Aucun raccourci pour l'instant";
    itemsBox.appendChild(emptyHint);
    bubble.appendChild(itemsBox);

    const EMOJI_KIND = { "⚙": "settings", "🎨": "settings", "🎙": "settings", "🔔": "settings", "🖥": "server", "💬": "chat", "🔊": "voice", "#": "text" };
    const chips = new Map();     // clé -> bulle
    let layout = [];             // rangées de clés, ex. [[a, b], [c]] (2 bulles max par rangée)
    let firstSyncDone = false;
    let drag = null;

    function readKinds() {
        try { return JSON.parse(localStorage.getItem("qaKinds") || "{}"); } catch (e) { return {}; }
    }
    function readChosen() {
        try { return JSON.parse(localStorage.getItem("qaChosen") || "[]"); } catch (e) { return []; }
    }
    function writeChosen(list) {
        try { localStorage.setItem("qaChosen", JSON.stringify(list)); } catch (e) {}
    }
    function readLayout() {
        try {
            const l = JSON.parse(localStorage.getItem("qaLayout") || "[]");
            return Array.isArray(l) ? l.filter(Array.isArray) : [];
        } catch (e) { return []; }
    }
    function writeLayout(rows) {
        try { localStorage.setItem("qaLayout", JSON.stringify(rows)); } catch (e) {}
    }

    function parseItem(item) {
        const c = item.cloneNode(true);
        c.querySelectorAll(".qa-remove").forEach(x => x.remove());
        let label = c.textContent.replace(/\s+/g, " ").trim();
        let kind = null;
        const m = label.match(/^(#|\p{Extended_Pictographic})\uFE0F?\s*/u);
        if (m) { kind = EMOJI_KIND[m[1]] || null; label = label.slice(m[0].length); }
        label = label.replace(/^[#\s]+/, "").replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, "").trim();
        return { label: label || "Raccourci", kind: readKinds()[label] || kind || "bolt" };
    }

    // --- Rangées : on garde l'arrangement sauvegardé, les nouvelles bulles vont à la fin ---
    function computeLayout(present, order) {
        const placed = new Set();
        const rows = [];
        readLayout().forEach(row => {
            const r = row.filter(k => present.has(k) && !placed.has(k)).slice(0, 2);
            r.forEach(k => placed.add(k));
            if (r.length) rows.push(r);
        });
        order.forEach(k => { if (!placed.has(k)) { rows.push([k]); placed.add(k); } });
        return rows;
    }

    // Copie "fantôme" qui s'efface sur place quand une bulle est retirée
    function spawnGhost(chip, rect, boxRect) {
        const g = chip.cloneNode(true);
        g.classList.remove("pop");
        g.classList.add("qa-ghost");
        g.style.cssText =
            "position:absolute;margin:0;pointer-events:none;" +
            "left:" + (rect.left - boxRect.left + itemsBox.scrollLeft) + "px;" +
            "top:" + (rect.top - boxRect.top + itemsBox.scrollTop) + "px;" +
            "width:" + rect.width + "px;height:" + rect.height + "px;";
        itemsBox.appendChild(g);
        const a = g.animate(
            [{ opacity: 1, transform: "scale(1)", filter: "blur(0px)" },
                { opacity: 0, transform: "scale(0.8)", filter: "blur(3px)" }],
            { duration: 350, easing: "ease-out", fill: "forwards" }
        );
        a.onfinish = () => g.remove();
    }

    // Place les bulles dans leurs rangées, et anime les déplacements (technique "FLIP")
    function renderLayout(rowsKeys, removed) {
        const boxRect = itemsBox.getBoundingClientRect();
        const before = new Map();
        chips.forEach(chip => { if (chip.isConnected) before.set(chip, chip.getBoundingClientRect()); });

        (removed || []).forEach(chip => {
            if (chip.isConnected) spawnGhost(chip, chip.getBoundingClientRect(), boxRect);
            chip.remove();
        });

        const oldRows = Array.from(itemsBox.querySelectorAll(":scope > .qa-row"));
        rowsKeys.forEach((keys, i) => {
            let row = oldRows[i];
            if (!row) {
                row = document.createElement("div");
                itemsBox.appendChild(row);
                oldRows[i] = row;
            }
            row.className = "qa-row" + (keys.length > 1 ? " pair" : "");
            keys.forEach((k, j) => {
                const chip = chips.get(k);
                if (chip && row.children[j] !== chip) row.insertBefore(chip, row.children[j] || null);
            });
        });
        oldRows.slice(rowsKeys.length).forEach(r => r.remove());

        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        chips.forEach(chip => {
            const b = before.get(chip);
            if (!b || !chip.isConnected) return;
            const a = chip.getBoundingClientRect();
            const dx = b.left - a.left, dy = b.top - a.top;
            if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
            chip.animate(
                [{ transform: "translate(" + dx + "px," + dy + "px)" }, { transform: "none" }],
                { duration: 380, easing: "cubic-bezier(0.34, 1.2, 0.64, 1)" }
            );
        });
    }

    // --- Glisser-déposer ---
    function planLayout(rows, dragKey, targetKey, zone, fy) {
        const next = rows.map(r => r.filter(k => k !== dragKey)).filter(r => r.length);
        const ri = next.findIndex(r => r.includes(targetKey));
        if (ri < 0) return rows;
        const row = next[ri];
        if (zone === "above") next.splice(ri, 0, [dragKey]);
        else if (zone === "below") next.splice(ri + 1, 0, [dragKey]);
        else if (row.length >= 2) next.splice(fy < 0.5 ? ri : ri + 1, 0, [dragKey]);   // rangée pleine : nouvelle rangée
        else row.splice(row.indexOf(targetKey) + (zone === "right" ? 1 : 0), 0, dragKey);
        return next;
    }

    function beginDrag(chip, e) {
        if (e.button !== 0 || !bubble.classList.contains("open")) return;
        if (e.target.closest(".qa-chip-x")) return;
        drag = { chip, id: e.pointerId, x0: e.clientX, y0: e.clientY, active: false, float: null, offX: 0, offY: 0, lastPlan: 0 };
        // Sur toute la page : déplacer une bulle dans le DOM ne doit pas couper le suivi de la souris
        document.addEventListener("pointermove", moveDrag);
        document.addEventListener("pointerup", endDrag);
        document.addEventListener("pointercancel", endDrag);
    }

    function activateDrag(e) {
        const chip = drag.chip;
        const r = chip.getBoundingClientRect();
        drag.active = true;
        drag.offX = e.clientX - r.left;
        drag.offY = e.clientY - r.top;
        const f = chip.cloneNode(true);
        f.classList.remove("pop");
        f.classList.add("qa-float");
        f.style.width = r.width + "px";
        f.style.height = r.height + "px";
        bubble.appendChild(f);
        drag.float = f;
        chip.classList.add("qa-dragging");
        document.body.style.cursor = "grabbing";
    }

    function positionFloat(e) {
        const b = bubble.getBoundingClientRect();
        drag.float.style.left = (e.clientX - drag.offX - b.left - bubble.clientLeft) + "px";
        drag.float.style.top = (e.clientY - drag.offY - b.top - bubble.clientTop) + "px";
    }

    function planFromPointer(e) {
        const now = performance.now();
        if (now - drag.lastPlan < 140) return;   // laisse finir l'animation précédente

        // Pointeur au-dessus de sa propre place : rien à changer
        const me = drag.chip.getBoundingClientRect();
        if (e.clientX >= me.left && e.clientX <= me.right && e.clientY >= me.top && e.clientY <= me.bottom) return;

        // Bulle la plus proche du pointeur
        let best = null, bestD = Infinity, bestRect = null;
        chips.forEach((chip, key) => {
            if (chip === drag.chip) return;
            const r = chip.getBoundingClientRect();
            const dx = Math.max(r.left - e.clientX, 0, e.clientX - r.right);
            const dy = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
            const d = Math.hypot(dx, dy);
            if (d < bestD) { bestD = d; best = key; bestRect = r; }
        });
        if (!best || bestD > 40) return;

        const fy = (e.clientY - bestRect.top) / bestRect.height;
        const fx = (e.clientX - bestRect.left) / bestRect.width;
        let zone;
        if (fy < 0.25) zone = "above";
        else if (fy > 0.75) zone = "below";
        else zone = fx < 0.5 ? "left" : "right";

        const next = planLayout(layout, drag.chip._key, best, zone, fy);
        if (JSON.stringify(next) === JSON.stringify(layout)) return;
        layout = next;
        drag.lastPlan = now;
        renderLayout(layout);
        bubble.style.setProperty("--qa-n", layout.length);
    }

    function moveDrag(e) {
        if (!drag || e.pointerId !== drag.id) return;
        if (e.buttons === 0) { endDrag(e); return; }   // bouton relâché hors de la fenêtre : on termine
        if (!drag.active) {
            if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return;
            activateDrag(e);
        }
        positionFloat(e);
        planFromPointer(e);
    }

    function endDrag(e) {
        if (!drag || e.pointerId !== drag.id) return;
        const d = drag;
        drag = null;
        document.removeEventListener("pointermove", moveDrag);
        document.removeEventListener("pointerup", endDrag);
        document.removeEventListener("pointercancel", endDrag);
        if (!d.active) return;

        document.body.style.cursor = "";
        writeLayout(layout);

        // La bulle flottante se pose à sa place
        const t = d.chip.getBoundingClientRect();
        const b = bubble.getBoundingClientRect();
        const f = d.float;
        const a = f.animate(
            [{ left: f.style.left, top: f.style.top, transform: "scale(1.04)" },
                { left: (t.left - b.left - bubble.clientLeft) + "px", top: (t.top - b.top - bubble.clientTop) + "px", transform: "scale(1)" }],
            { duration: 180, easing: "ease-out", fill: "forwards" }
        );
        a.onfinish = () => { f.remove(); d.chip.classList.remove("qa-dragging"); };

        d.chip._justDragged = true;               // évite que le relâchement compte comme un clic
        setTimeout(() => { d.chip._justDragged = false; }, 60);
    }

    // Est-ce qu'on est déjà à l'endroit du raccourci ? (retourne le message, ou null)
    function readMeta() {
        try { return JSON.parse(localStorage.getItem("qaMeta") || "{}"); } catch (e) { return {}; }
    }
    function readSigs() {
        try { return JSON.parse(localStorage.getItem("qaSigs") || "{}"); } catch (e) { return {}; }
    }

    // "Photo" de l'écran : adresse, pages visibles et éléments actifs (onglet, conversation...)
    function uiSignature() {
        const parts = [location.pathname + location.search + location.hash];
        document.querySelectorAll('[id^="page-"]').forEach(p => {
            if (!p.getClientRects().length) return;
            parts.push(p.id);
            p.querySelectorAll(".active, [aria-selected='true'], [aria-current]").forEach(a => {
                const name = a.id || (a.dataset && (a.dataset.tab || a.dataset.page)) || a.tagName;
                parts.push(name + ":" + (a.textContent || "").trim().slice(0, 24));
            });
        });
        return parts.join("|");
    }

    // On retient à quoi ressemble l'écran une fois le raccourci ouvert
    function learnSignature(key) {
        const meta = readMeta()[key];
        if (!meta || (meta.type !== "settings" && meta.type !== "dm")) return;
        const save = () => {
            try {
                const s = readSigs();
                s[key] = uiSignature();
                localStorage.setItem("qaSigs", JSON.stringify(s));
            } catch (e) {}
        };
        setTimeout(save, 700);
        setTimeout(save, 1600);   // si la page met du temps à charger
    }

    // Est-ce qu'on est déjà à l'endroit du raccourci ? (retourne le message, ou null)
    function alreadyThereMessage(key, label) {
        const meta = readMeta()[key];
        if (!meta) return null;

        // Réglages et messages privés : on compare avec la "photo" de l'écran
        if (meta.type === "settings" || meta.type === "dm") {
            const sig = readSigs()[key];
            if (!sig || sig !== uiSignature()) return null;
            return meta.type === "dm" ? "Tu es déjà dans tes messages privés" : "Tu es déjà dans « " + label + " »";
        }

        // Serveurs et salons
        if (!meta.serverCode) return null;
        const serverView = document.getElementById("page-server-view");
        const inServerView = !!(serverView && serverView.getClientRects().length);
        const activeCode = document.querySelector(".server-item.active-server")?.dataset.serverInviteCode || "";
        if (!inServerView || activeCode !== meta.serverCode) return null;

        if (meta.type === "server") return "Tu es déjà sur ce serveur";

        if (meta.type === "channel" && meta.channelId) {
            const el = document.querySelector('.ch-item[data-channel-id="' + String(meta.channelId).replace(/"/g, "") + '"]');
            if (!el) return null;
            if (meta.channelType === "voice") {
                // dans l'appel ET on regarde la page de l'appel (aucun salon texte ouvert)
                if (el.classList.contains("active-voice") && !document.querySelector(".ch-item.active")) {
                    return "Tu es déjà dans ce salon vocal";
                }
                return null;
            }
            if (el.classList.contains("active")) return "Tu es déjà dans ce salon";
        }
        return null;
    }

    function shakeChip(chip) {
        chip.animate(
            [{ transform: "translateX(0)" }, { transform: "translateX(-4px)" }, { transform: "translateX(4px)" },
                { transform: "translateX(-3px)" }, { transform: "translateX(2px)" }, { transform: "translateX(0)" }],
            { duration: 280, easing: "ease-in-out" }
        );
    }

    function makeChip(label, kind) {
        const chip = document.createElement("div");
        chip.className = "qa-chip";
        chip.setAttribute("role", "button");
        chip.tabIndex = 0;
        chip.innerHTML = ICONS[kind] || ICONS.bolt;

        const t = document.createElement("span");
        t.className = "qa-chip-label";
        const tm = label.match(/^(\[[^\]]+\])\s*(.+)$/);   // "[EXL] Général" -> étiquette + nom
        if (tm) {
            const tag = document.createElement("span");
            tag.className = "qa-chip-tag";
            tag.textContent = tm[1];
            t.append(tag, document.createTextNode(" " + tm[2]));
        } else {
            t.textContent = label;
        }
        const x = document.createElement("span");
        x.className = "qa-chip-x";
        x.title = "Retirer";
        x.textContent = "✕";
        chip.append(t, x);

        const go = () => {
            if (chip._justDragged) return;
            const msg = alreadyThereMessage(chip._key, label);
            if (msg) {
                if (typeof showToast === "function") showToast(msg);
                shakeChip(chip);
                return;                      // on ne ferme pas la bulle
            }
            if (chip._proxy) chip._proxy.click();
            learnSignature(chip._key);
            setOpen(false);
        };
        chip.addEventListener("click", (e) => { if (e.target !== x) go(); });
        x.addEventListener("click", (e) => {
            e.stopPropagation();
            writeChosen(readChosen().filter(k => k !== chip._key));
            const rm = chip._proxy && chip._proxy.querySelector(".qa-remove");
            if (rm) rm.click();
            syncChips();
        });
        chip.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); }
        });
        chip.addEventListener("animationend", (e) => { if (e.target === chip) chip.classList.remove("pop"); });

        chip.addEventListener("pointerdown", (e) => beginDrag(chip, e));
        return chip;
    }

    function syncChips() {
        if (drag && drag.active) return;     // pas pendant un glisser-déposer

        const chosen = new Set(readChosen());
        const items = Array.from(document.querySelectorAll("#quick-access-list .quick-access-item"));
        const keep = new Set();
        const order = [];

        items.forEach(item => {
            const { label, kind } = parseItem(item);
            const key = kind + "|" + label;
            // Seulement ce qui a été choisi avec le + (et pas de doublon caché)
            if (!chosen.has(key) || keep.has(key)) return;
            keep.add(key);
            order.push(key);

            let chip = chips.get(key);
            if (!chip) {
                chip = makeChip(label, kind);
                chip._key = key;
                chips.set(key, chip);
                if (firstSyncDone) chip.classList.add("pop");
            }
            chip._proxy = item;
        });

        const removed = [];
        chips.forEach((chip, key) => {
            if (!keep.has(key)) { removed.push(chip); chips.delete(key); }
        });

        layout = computeLayout(keep, order);
        writeLayout(layout);
        renderLayout(layout, removed);

        bubble.style.setProperty("--qa-n", layout.length);
        bubble.classList.toggle("has-items", keep.size > 0);
        firstSyncDone = true;
    }

    const qaList = document.getElementById("quick-access-list");
    if (qaList) new MutationObserver(syncChips).observe(qaList, { childList: true, subtree: true });
    syncChips();
    setTimeout(syncChips, 1500);   // au cas où la liste se remplit après le chargement
})();






// Charger au démarrage
loadQuickAccess();

router();
updateAuthUI();
loadUserProfile();
if (currentUserId) loadServers();