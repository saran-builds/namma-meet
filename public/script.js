
const socket = io({
    autoConnect: false
});

// =====================================
// HTML ELEMENTS
// =====================================

const languageSelect = document.getElementById("language");
const statusText = document.getElementById("status");
const chatBox = document.getElementById("chatBox");
const messageInput = document.getElementById("messageInput");
const typingIndicator = document.getElementById("typingIndicator");

const startBtn = document.getElementById("startBtn");
const nextBtn = document.getElementById("nextBtn");
const sendBtn = document.getElementById("sendBtn");

const localVideo = document.getElementById("localVideo");
const remoteVideo = document.getElementById("remoteVideo");
const youLabel = document.getElementById("youLabel");

const cameraToggleBtn = document.getElementById("cameraToggleBtn");
const micToggleBtn = document.getElementById("micToggleBtn");

const endChatBtn = document.getElementById("endChatBtn");
const reportBtn = document.getElementById("reportBtn");
const blockBtn = document.getElementById("blockBtn");

const searchPanel = document.getElementById("searchPanel");
const searchTitle = document.getElementById("searchTitle");
const searchDescription = document.getElementById("searchDescription");
const cancelSearchBtn = document.getElementById("cancelSearchBtn");

const remoteMediaStatus = document.getElementById("remoteMediaStatus");
const remoteCameraStatus = document.getElementById("remoteCameraStatus");
const remoteMicStatus = document.getElementById("remoteMicStatus");

// =====================================
// CONNECTION VARIABLES
// =====================================

let isMatched = false;
let isSearching = false;
let isCancellingSearch = false;
let isInitiator = false;

let partnerVideoReady = false;
let offerCreated = false;
let isVideoConnected = false;

let localStream = null;
let peerConnection = null;
let remoteStream = null;

let pendingCandidates = [];

let reconnectTimer = null;
let connectionFailureTimer = null;

let iceRestartAttempts = 0;
const MAX_ICE_RESTARTS = 2;

let rtcConfiguration = {
    iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" }
    ]
};

let iceServersLoaded = false;
let remoteMediaState = null;

let currentLanguage = "en";
let currentStatusKey = "find";

let typingTimer = null;
let isTypingSent = false;

// =====================================
// LANGUAGE TRANSLATIONS
// =====================================

const translations = {
    en: {
        subtitle: "Meet and chat with strangers",
        language: "Language:",
        you: "You",
        stranger: "Stranger",
        cameraOffLabel: "Camera Off",

        chatTitle: "Text Chat",
        welcome: "Welcome to MEETON! Click Start to connect with a stranger.",

        start: "Start",
        next: "Next Stranger",
        send: "Send",

        endChat: "End Chat",
        report: "Report User",
        block: "Block User",

        cameraOn: "Turn Camera On",
        cameraOff: "Turn Camera Off",
        micOn: "Unmute Microphone",
        micOff: "Mute Microphone",

        placeholder: "Type your message...",

        find: "Click Start to find a stranger.",
        cameraStarting: "Opening your camera and microphone...",
        waiting: "Your camera is on. Searching for a stranger...",
        connecting: "Stranger found! Connecting video and audio...",
        connected: "Video connected! You can now chat.",
        reconnecting: "Connection interrupted. Trying to reconnect...",
        cancelling: "Cancelling your search...",
        disconnected: "Stranger disconnected. Your camera remains on. Click Start to find another.",
        ended: "You ended the chat.",
        blocked: "User blocked. Click Start to find another stranger.",

        cameraError: "Please allow camera and microphone access.",
        videoFailed: "Video connection failed. Click Next Stranger to try again.",
        socketDisconnected: "Server connection lost. Please check your internet connection.",

        searchTitle: "Finding someone for you...",
        searchDescription: "Searching for a stranger to connect with.",
        cancelSearch: "Cancel Search",

        cancellingSearch: "Cancelling search...",
        cancellingDescription: "Please wait while we cancel your search.",

        remoteCameraOn: "📹 Camera On",
        remoteCameraOff: "📹 Camera Off",
        remoteMicOn: "🎙 Mic On",
        remoteMicOff: "🎙 Mic Muted",

        typing: "Stranger is typing...",
        rateLimited: "You're sending messages too quickly. Please slow down.",
        reportLimited: "Too many reports. Please try again later."
    },

    ta: {
        subtitle: "புதிய நண்பர்களை சந்தித்து பேசுங்கள்",
        language: "மொழி:",
        you: "நீங்கள்",
        stranger: "அந்நியர்",
        cameraOffLabel: "கேமரா நிறுத்தப்பட்டுள்ளது",

        chatTitle: "குறுஞ்செய்தி அரட்டை",
        welcome: "MEETON-க்கு வரவேற்கிறோம்! ஒருவருடன் இணைய Start அழுத்தவும்.",

        start: "தொடங்கு",
        next: "அடுத்த நபர்",
        send: "அனுப்பு",

        endChat: "அரட்டையை முடி",
        report: "புகார் செய்",
        block: "தடை செய்",

        cameraOn: "கேமராவை இயக்கு",
        cameraOff: "கேமராவை நிறுத்து",
        micOn: "மைக்ரோஃபோனை இயக்கு",
        micOff: "மைக்ரோஃபோனை நிறுத்து",

        placeholder: "உங்கள் செய்தியை எழுதுங்கள்...",

        find: "ஒருவரைத் தேட Start அழுத்தவும்.",
        cameraStarting: "கேமரா மற்றும் மைக்ரோஃபோன் திறக்கப்படுகிறது...",
        waiting: "கேமரா இயக்கத்தில் உள்ளது. ஒருவரைத் தேடுகிறோம்...",
        connecting: "நபர் கிடைத்தார்! வீடியோ இணைக்கப்படுகிறது...",
        connected: "வீடியோ இணைக்கப்பட்டது! இப்போது அரட்டை செய்யலாம்.",
        reconnecting: "இணைப்பு துண்டிக்கப்பட்டது. மீண்டும் இணைக்க முயற்சிக்கிறோம்...",
        cancelling: "தேடல் ரத்து செய்யப்படுகிறது...",
        disconnected: "மற்றவர் வெளியேறிவிட்டார். உங்கள் கேமரா இயக்கத்தில் உள்ளது. புதிய நபரைத் தேட Start அழுத்தவும்.",
        ended: "நீங்கள் அரட்டையை முடித்துவிட்டீர்கள்.",
        blocked: "பயனர் தடுக்கப்பட்டார். புதிய நபரைத் தேடுங்கள்.",

        cameraError: "கேமரா மற்றும் மைக்ரோஃபோன் அனுமதி வழங்கவும்.",
        videoFailed: "வீடியோ இணைப்பு தோல்வியடைந்தது. மீண்டும் முயற்சிக்கவும்.",
        socketDisconnected: "சர்வர் இணைப்பு துண்டிக்கப்பட்டது. இணைய இணைப்பைச் சரிபார்க்கவும்.",

        searchTitle: "உங்களுக்காக ஒருவரைத் தேடுகிறோம்...",
        searchDescription: "அரட்டையாட ஒருவரைத் தேடுகிறோம்.",
        cancelSearch: "தேடலை ரத்து செய்",

        cancellingSearch: "தேடல் ரத்து செய்யப்படுகிறது...",
        cancellingDescription: "உங்கள் தேடலை ரத்து செய்கிறோம். காத்திருக்கவும்.",

        remoteCameraOn: "📹 கேமரா இயக்கத்தில்",
        remoteCameraOff: "📹 கேமரா நிறுத்தப்பட்டது",
        remoteMicOn: "🎙 மைக் இயக்கத்தில்",
        remoteMicOff: "🎙 மைக் முடக்கப்பட்டது",

        typing: "மற்றவர் தட்டச்சு செய்கிறார்...",
        rateLimited: "மிக வேகமாக செய்தி அனுப்புகிறீர்கள். சிறிது நேரம் காத்திருக்கவும்.",
        reportLimited: "அதிக புகார்கள் சமர்ப்பிக்கப்பட்டுள்ளன. பின்னர் முயற்சிக்கவும்."
    }
};

// =====================================
// STATUS AND LANGUAGE
// =====================================

function t(key) {
    return translations[currentLanguage][key] || key;
}

function setStatus(key) {
    currentStatusKey = key;
    statusText.textContent = t(key);
}

function updateLanguage() {

    currentLanguage =
        languageSelect.value === "ta" ? "ta" : "en";

    document.documentElement.lang = currentLanguage;

    document.getElementById("subtitle").textContent = t("subtitle");
    document.getElementById("languageLabel").textContent = t("language");
    document.getElementById("chatTitle").textContent = t("chatTitle");
    document.getElementById("welcomeMessage").textContent = t("welcome");

    startBtn.textContent = t("start");
    nextBtn.textContent = t("next");
    sendBtn.textContent = t("send");

    endChatBtn.textContent = t("endChat");
    reportBtn.textContent = t("report");
    blockBtn.textContent = t("block");

    messageInput.placeholder = t("placeholder");

    // Translate homepage elements.
    document.querySelectorAll("[data-en][data-ta]").forEach(element => {
        element.textContent =
            element.getAttribute("data-" + currentLanguage);
    });

    setStatus(currentStatusKey);
    updateSearchPanelText();
    updateRemoteMediaStatus(remoteMediaState);

    if (!typingIndicator.hidden) {
        typingIndicator.textContent = t("typing");
    }

    updateMediaButtons();
}

languageSelect.addEventListener("change", updateLanguage);

// =====================================
// SEARCH PANEL
// =====================================

function showSearchPanel() {
    searchPanel.hidden = false;
    cancelSearchBtn.disabled = false;

    updateSearchPanelText();
}

function hideSearchPanel() {
    searchPanel.hidden = true;
    cancelSearchBtn.disabled = true;
}

function updateSearchPanelText() {

    if (isCancellingSearch) {
        searchTitle.textContent = t("cancellingSearch");
        searchDescription.textContent = t("cancellingDescription");
        cancelSearchBtn.textContent = t("cancellingSearch");
    } else {
        searchTitle.textContent = t("searchTitle");
        searchDescription.textContent = t("searchDescription");
        cancelSearchBtn.textContent = t("cancelSearch");
    }
}

// =====================================
// ICE SERVER CONFIGURATION
// =====================================

async function loadIceServers() {

    try {
        const response = await fetch("/api/ice-servers", {
            cache: "no-store"
        });

        if (!response.ok) {
            throw new Error("Unable to load ICE servers.");
        }

        const data = await response.json();

        if (
            Array.isArray(data.iceServers) &&
            data.iceServers.length > 0
        ) {
            rtcConfiguration.iceServers = data.iceServers;
        }

        iceServersLoaded = true;

        console.log(
            "TURN configured:",
            Boolean(data.turnConfigured)
        );

    } catch (error) {
        console.warn("Using fallback STUN servers:", error);

        iceServersLoaded = true;
    }
}

// =====================================
// CHAT INTERFACE
// =====================================

function setChatEnabled(enabled) {

    const canChat = Boolean(
        enabled &&
        isMatched &&
        peerConnection &&
        (
            peerConnection.iceConnectionState === "connected" ||
            peerConnection.iceConnectionState === "completed"
        )
    );

    messageInput.disabled = !canChat;
    sendBtn.disabled = !canChat;

    isVideoConnected = canChat;
}

function setSafetyEnabled(enabled) {
    endChatBtn.disabled = !enabled;
    reportBtn.disabled = !enabled;
    blockBtn.disabled = !enabled;
}

function clearChat() {
    chatBox.innerHTML = "";
    hideTypingIndicator();
}

// =====================================
// MESSAGE TIMESTAMPS
// =====================================

function formatMessageTime(timestamp) {

    const date = new Date(timestamp || Date.now());

    if (Number.isNaN(date.getTime())) {
        return "";
    }

    return new Intl.DateTimeFormat(
        currentLanguage === "ta" ? "ta-IN" : "en-IN",
        {
            hour: "2-digit",
            minute: "2-digit"
        }
    ).format(date);
}

function showMessage(message, sender, timestamp = Date.now()) {

    const messageElement = document.createElement("div");

    messageElement.classList.add("message");

    if (sender === "You") {
        messageElement.classList.add("you-message");
    } else {
        messageElement.classList.add("stranger-message");
    }

    const senderElement = document.createElement("strong");

    senderElement.textContent =
        (sender === "You" ? t("you") : t("stranger")) + ": ";

    const textElement = document.createElement("span");

    textElement.className = "message-text";
    textElement.textContent = message;

    const timeElement = document.createElement("time");

    timeElement.className = "message-time";
    timeElement.dateTime = new Date(timestamp).toISOString();
    timeElement.textContent = formatMessageTime(timestamp);

    messageElement.appendChild(senderElement);
    messageElement.appendChild(textElement);
    messageElement.appendChild(timeElement);

    hideTypingIndicator();

    chatBox.appendChild(messageElement);

    chatBox.scrollTop = chatBox.scrollHeight;
}

// =====================================
// TYPING INDICATOR
// =====================================

function hideTypingIndicator() {
    typingIndicator.hidden = true;
}

function showTypingIndicator() {
    typingIndicator.textContent = t("typing");
    typingIndicator.hidden = false;
}

function stopTyping() {

    if (typingTimer) {
        clearTimeout(typingTimer);
        typingTimer = null;
    }

    if (isTypingSent && socket.connected && isMatched) {
        socket.emit("stop-typing");
    }

    isTypingSent = false;
}

function handleLocalTyping() {

    if (
        !isMatched ||
        !isVideoConnected ||
        !socket.connected
    ) {
        return;
    }

    if (!isTypingSent) {
        socket.emit("typing");
        isTypingSent = true;
    }

    if (typingTimer) {
        clearTimeout(typingTimer);
    }

    typingTimer = setTimeout(() => {
        stopTyping();
    }, 1000);
}

messageInput.addEventListener("input", handleLocalTyping);

socket.on("partner-typing", () => {
    if (!isMatched) return;
    showTypingIndicator();
});

socket.on("partner-stop-typing", () => {
    hideTypingIndicator();
});

// =====================================
// SVG ICONS
// =====================================

const icons = {

    cameraOn: `
        <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="6" width="13" height="12" rx="2"></rect>
            <path d="m16 10 5-3v10l-5-3z"></path>
        </svg>
    `,

    cameraOff: `
        <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="6" width="13" height="12" rx="2"></rect>
            <path d="m16 10 5-3v10l-5-3z"></path>
            <path d="M2 2 22 22"></path>
        </svg>
    `,

    micOn: `
        <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="9" y="2" width="6" height="12" rx="3"></rect>
            <path d="M5 10a7 7 0 0 0 14 0"></path>
            <path d="M12 19v3"></path>
            <path d="M8 22h8"></path>
        </svg>
    `,

    micOff: `
        <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="9" y="2" width="6" height="12" rx="3"></rect>
            <path d="M5 10a7 7 0 0 0 14 0"></path>
            <path d="M12 19v3"></path>
            <path d="M8 22h8"></path>
            <path d="M2 2 22 22"></path>
        </svg>
    `
};

// =====================================
// LOCAL MEDIA STATUS
// =====================================

function getLocalMediaState() {

    const videoTrack = localStream
        ? localStream.getVideoTracks().find(
            track => track.readyState === "live"
        )
        : null;

    const audioTrack = localStream
        ? localStream.getAudioTracks().find(
            track => track.readyState === "live"
        )
        : null;

    return {
        cameraEnabled: Boolean(
            videoTrack && videoTrack.enabled && !videoTrack.muted
        ),

        microphoneEnabled: Boolean(
            audioTrack && audioTrack.enabled && !audioTrack.muted
        )
    };
}

function sendMediaState() {

    if (!isMatched || !socket.connected) return;

    socket.emit("media-state", getLocalMediaState());
}

function updateMediaButtons() {

    const videoTrack = localStream
        ? localStream.getVideoTracks().find(
            track => track.readyState === "live"
        )
        : null;

    const audioTrack = localStream
        ? localStream.getAudioTracks().find(
            track => track.readyState === "live"
        )
        : null;

    const cameraIsOn = Boolean(
        videoTrack && videoTrack.enabled
    );

    const microphoneIsOn = Boolean(
        audioTrack && audioTrack.enabled
    );

    cameraToggleBtn.disabled = !videoTrack;
    micToggleBtn.disabled = !audioTrack;

    // Camera button.
    cameraToggleBtn.innerHTML = cameraIsOn
        ? icons.cameraOn
        : icons.cameraOff;

    cameraToggleBtn.title = t(
        cameraIsOn ? "cameraOff" : "cameraOn"
    );

    cameraToggleBtn.setAttribute(
        "aria-label",
        cameraToggleBtn.title
    );

    cameraToggleBtn.setAttribute(
        "aria-pressed",
        String(!cameraIsOn)
    );

    cameraToggleBtn.classList.toggle(
        "is-off",
        Boolean(videoTrack && !cameraIsOn)
    );

    // Microphone button.
    micToggleBtn.innerHTML = microphoneIsOn
        ? icons.micOn
        : icons.micOff;

    micToggleBtn.title = t(
        microphoneIsOn ? "micOff" : "micOn"
    );

    micToggleBtn.setAttribute(
        "aria-label",
        micToggleBtn.title
    );

    micToggleBtn.setAttribute(
        "aria-pressed",
        String(Boolean(audioTrack && !microphoneIsOn))
    );

    micToggleBtn.classList.toggle(
        "is-off",
        Boolean(audioTrack && !microphoneIsOn)
    );

    youLabel.textContent = cameraIsOn
        ? t("you")
        : (videoTrack ? t("cameraOffLabel") : t("you"));
}

// =====================================
// REMOTE MEDIA STATUS
// =====================================

function updateRemoteMediaStatus(state) {

    remoteMediaState = state;

    if (!state || !isMatched) {
        remoteMediaStatus.hidden = true;
        return;
    }

    remoteMediaStatus.hidden = false;

    remoteCameraStatus.textContent = state.cameraEnabled
        ? t("remoteCameraOn")
        : t("remoteCameraOff");

    remoteMicStatus.textContent = state.microphoneEnabled
        ? t("remoteMicOn")
        : t("remoteMicOff");

    remoteCameraStatus.classList.toggle(
        "is-off",
        !state.cameraEnabled
    );

    remoteMicStatus.classList.toggle(
        "is-off",
        !state.microphoneEnabled
    );
}

socket.on("partner-media-state", state => {

    if (!isMatched) return;

    if (
        !state ||
        typeof state.cameraEnabled !== "boolean" ||
        typeof state.microphoneEnabled !== "boolean"
    ) {
        return;
    }

    updateRemoteMediaStatus(state);
});

// =====================================
// CAMERA AND MICROPHONE
// =====================================

async function startVideo() {

    if (
        localStream &&
        localStream.getTracks().length > 0 &&
        localStream.getTracks().every(
            track => track.readyState === "live"
        )
    ) {
        localVideo.srcObject = localStream;

        updateMediaButtons();

        return;
    }

    stopLocalCamera();

    if (
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
    ) {
        throw new Error("Camera access requires HTTPS or localhost.");
    }

    localStream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true
    });

    localVideo.srcObject = localStream;

    // Detect device or track failures.
    localStream.getTracks().forEach(track => {

        track.addEventListener("ended", () => {

            updateMediaButtons();
            sendMediaState();

            console.warn(track.kind + " track ended.");
        });

    });

    try {
        await localVideo.play();
    } catch (error) {
        console.warn("Local video playback:", error);
    }

    updateMediaButtons();
}

function stopLocalCamera() {

    if (localStream) {
        localStream.getTracks().forEach(track => {
            track.stop();
        });

        localStream = null;
    }

    localVideo.srcObject = null;

    updateMediaButtons();
}

// Camera toggle.
cameraToggleBtn.addEventListener("click", () => {

    if (!localStream) return;

    const track = localStream.getVideoTracks().find(
        item => item.readyState === "live"
    );

    if (!track) return;

    track.enabled = !track.enabled;

    updateMediaButtons();
    sendMediaState();
});

// Microphone toggle.
micToggleBtn.addEventListener("click", () => {

    if (!localStream) return;

    const track = localStream.getAudioTracks().find(
        item => item.readyState === "live"
    );

    if (!track) return;

    track.enabled = !track.enabled;

    updateMediaButtons();
    sendMediaState();
});

// =====================================
// WEBRTC CONNECTION TIMERS
// =====================================

function clearConnectionTimers() {

    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }

    if (connectionFailureTimer) {
        clearTimeout(connectionFailureTimer);
        connectionFailureTimer = null;
    }
}

function scheduleConnectionFailure(pc) {

    if (connectionFailureTimer) return;

    connectionFailureTimer = setTimeout(() => {

        connectionFailureTimer = null;

        if (peerConnection !== pc || !isMatched) return;

        const state = pc.iceConnectionState;

        if (
            state !== "connected" &&
            state !== "completed"
        ) {
            setChatEnabled(false);
            setStatus("videoFailed");
        }

    }, 15000);
}

// =====================================
// ICE RESTART
// =====================================

async function restartIceConnection(pc) {

    if (
        !isMatched ||
        peerConnection !== pc ||
        !isInitiator ||
        iceRestartAttempts >= MAX_ICE_RESTARTS
    ) {
        return;
    }

    if (pc.signalingState !== "stable") {

        if (!reconnectTimer) {

            reconnectTimer = setTimeout(() => {

                reconnectTimer = null;

                if (
                    peerConnection === pc &&
                    pc.signalingState === "stable"
                ) {
                    restartIceConnection(pc);
                }

            }, 1500);
        }

        return;
    }

    iceRestartAttempts++;

    try {

        setStatus("reconnecting");

        const offer = await pc.createOffer({
            iceRestart: true
        });

        if (peerConnection !== pc || !isMatched) return;

        await pc.setLocalDescription(offer);

        socket.emit("video-offer", pc.localDescription);

    } catch (error) {

        console.error("ICE restart error:", error);
    }
}

// =====================================
// ICE CONNECTION STATE
// =====================================

function handleIceConnectionState(pc) {

    if (peerConnection !== pc || !isMatched) return;

    const state = pc.iceConnectionState;

    console.log("ICE connection state:", state);

    if (
        state === "connected" ||
        state === "completed"
    ) {
        clearConnectionTimers();

        iceRestartAttempts = 0;

        setChatEnabled(true);
        setStatus("connected");

        return;
    }

    if (state === "checking") {

        setChatEnabled(false);
        setStatus("connecting");

        scheduleConnectionFailure(pc);

        return;
    }

    if (state === "disconnected") {

        setChatEnabled(false);
        setStatus("reconnecting");

        scheduleConnectionFailure(pc);

        if (isInitiator && !reconnectTimer) {

            reconnectTimer = setTimeout(() => {

                reconnectTimer = null;

                if (
                    peerConnection === pc &&
                    pc.iceConnectionState === "disconnected"
                ) {
                    restartIceConnection(pc);
                }

            }, 4000);
        }

        return;
    }

    if (state === "failed") {

        setChatEnabled(false);
        setStatus("reconnecting");

        scheduleConnectionFailure(pc);

        if (isInitiator) {
            restartIceConnection(pc);
        }
    }
}

// =====================================
// PENDING ICE CANDIDATES
// =====================================

async function flushPendingCandidates(pc) {

    if (
        peerConnection !== pc ||
        !pc.remoteDescription
    ) {
        return;
    }

    const candidates = pendingCandidates.splice(0);

    for (const candidate of candidates) {

        try {

            await pc.addIceCandidate(
                new RTCIceCandidate(candidate)
            );

        } catch (error) {

            console.error("Pending ICE candidate error:", error);
        }
    }
}

// =====================================
// CREATE PEER CONNECTION
// =====================================

function createPeerConnection() {

    if (peerConnection) return peerConnection;

    if (!localStream) {
        throw new Error("Local camera is not available.");
    }

    const pc = new RTCPeerConnection(rtcConfiguration);

    peerConnection = pc;

    remoteStream = new MediaStream();

    remoteVideo.srcObject = remoteStream;

    // Send our local media tracks.
    localStream.getTracks().forEach(track => {
        pc.addTrack(track, localStream);
    });

    // Receive remote media.
    pc.ontrack = event => {

        const incomingTracks =
            event.streams && event.streams.length > 0
                ? event.streams[0].getTracks()
                : [event.track];

        incomingTracks.forEach(track => {

            const alreadyAdded = remoteStream
                .getTracks()
                .some(existing => existing.id === track.id);

            if (!alreadyAdded) {
                remoteStream.addTrack(track);
            }
        });

        remoteVideo.play().catch(error => {
            console.warn("Remote video playback:", error);
        });
    };

    // Send ICE candidates.
    pc.onicecandidate = event => {

        if (
            event.candidate &&
            isMatched &&
            peerConnection === pc
        ) {
            socket.emit(
                "video-candidate",
                event.candidate.toJSON()
            );
        }
    };

    // Monitor connectivity.
    pc.oniceconnectionstatechange = () => {
        handleIceConnectionState(pc);
    };

    pc.onconnectionstatechange = () => {

        console.log(
            "WebRTC connection state:",
            pc.connectionState
        );
    };

    return pc;
}

// =====================================
// CLOSE PEER CONNECTION
// =====================================

function closePeerConnection() {

    clearConnectionTimers();

    if (peerConnection) {

        peerConnection.onconnectionstatechange = null;
        peerConnection.oniceconnectionstatechange = null;
        peerConnection.onicecandidate = null;
        peerConnection.ontrack = null;

        peerConnection.close();

        peerConnection = null;
    }

    remoteStream = null;
    pendingCandidates = [];

    remoteVideo.srcObject = null;

    partnerVideoReady = false;
    offerCreated = false;
    iceRestartAttempts = 0;

    setChatEnabled(false);
}

// =====================================
// CREATE VIDEO OFFER
// =====================================

async function maybeCreateOffer() {

    if (
        !isMatched ||
        !isInitiator ||
        !partnerVideoReady ||
        !localStream ||
        !peerConnection ||
        offerCreated
    ) {
        return;
    }

    const pc = peerConnection;

    try {

        offerCreated = true;

        const offer = await pc.createOffer();

        if (peerConnection !== pc || !isMatched) return;

        await pc.setLocalDescription(offer);

        socket.emit("video-offer", pc.localDescription);

    } catch (error) {

        offerCreated = false;

        console.error("Offer error:", error);
    }
}

// =====================================
// START SEARCH
// =====================================

startBtn.addEventListener("click", async () => {

    if (
        isSearching ||
        isCancellingSearch ||
        isMatched
    ) {
        return;
    }

    if (!socket.connected) {
        setStatus("socketDisconnected");
        return;
    }

    startBtn.disabled = true;

    setStatus("cameraStarting");

    try {

        // Open or reuse local camera and microphone.
        await startVideo();

        if (!socket.connected) {

            startBtn.disabled = false;
            setStatus("socketDisconnected");

            return;
        }

        clearChat();

        isSearching = true;
        isCancellingSearch = false;

        setStatus("waiting");
        showSearchPanel();

        socket.emit("start-chat");

    } catch (error) {

        console.error("Camera error:", error);

        stopLocalCamera();

        startBtn.disabled = false;

        hideSearchPanel();

        setStatus("cameraError");

        alert(t("cameraError"));
    }
});

// =====================================
// SERVER WAITING EVENT
// =====================================

socket.on("waiting", () => {

    if (!isSearching || isCancellingSearch) return;

    setStatus("waiting");
    showSearchPanel();
});

// =====================================
// CANCEL SEARCH
// =====================================

cancelSearchBtn.addEventListener("click", () => {

    if (!isSearching || isCancellingSearch) return;

    if (!socket.connected) {

        resetChat(false);

        setStatus("socketDisconnected");

        return;
    }

    isCancellingSearch = true;

    cancelSearchBtn.disabled = true;

    updateSearchPanelText();

    setStatus("cancelling");

    socket.emit("cancel-search");
});

// Server confirms cancellation.
socket.on("search-cancelled", () => {

    if (!isCancellingSearch) return;

    resetChat(false);

    clearChat();

    setStatus("find");

    // Camera and microphone remain active.
});

// =====================================
// MATCH FOUND
// =====================================

socket.on("matched", async data => {

    // Ignore a match if the user is cancelling.
    if (isCancellingSearch) return;

    isMatched = true;
    isSearching = false;

    hideSearchPanel();

    updateRemoteMediaStatus(null);

    isInitiator = Boolean(data && data.initiator);

    startBtn.disabled = true;
    nextBtn.disabled = false;

    setChatEnabled(false);
    setSafetyEnabled(true);

    clearChat();
    clearConnectionTimers();

    iceRestartAttempts = 0;

    setStatus("connecting");

    try {

        // Load STUN servers and TURN credentials when configured.
        if (!iceServersLoaded) {
            await loadIceServers();
        }

        if (!isMatched) return;

        if (!localStream) {
            await startVideo();
        }

        if (!isMatched) return;

        createPeerConnection();

        // Share camera and microphone state.
        sendMediaState();

        socket.emit("video-ready");

        await maybeCreateOffer();

    } catch (error) {

        console.error("Match video error:", error);

        socket.emit("end-chat");

        resetChat(true);

        setStatus("cameraError");
    }
});

// =====================================
// PARTNER VIDEO READY
// =====================================

socket.on("partner-video-ready", async () => {

    if (!isMatched) return;

    partnerVideoReady = true;

    await maybeCreateOffer();
});

// =====================================
// RECEIVE VIDEO OFFER
// =====================================

socket.on("video-offer", async offer => {

    if (!isMatched) return;

    try {

        const pc = peerConnection || createPeerConnection();

        if (pc.signalingState !== "stable") {
            console.warn("WebRTC negotiation is busy.");
            return;
        }

        await pc.setRemoteDescription(
            new RTCSessionDescription(offer)
        );

        await flushPendingCandidates(pc);

        const answer = await pc.createAnswer();

        if (peerConnection !== pc || !isMatched) return;

        await pc.setLocalDescription(answer);

        socket.emit("video-answer", pc.localDescription);

    } catch (error) {

        console.error("Offer handling error:", error);
    }
});

// =====================================
// RECEIVE VIDEO ANSWER
// =====================================

socket.on("video-answer", async answer => {

    const pc = peerConnection;

    if (
        !pc ||
        !isMatched ||
        pc.signalingState !== "have-local-offer"
    ) {
        return;
    }

    try {

        await pc.setRemoteDescription(
            new RTCSessionDescription(answer)
        );

        await flushPendingCandidates(pc);

    } catch (error) {

        console.error("Answer handling error:", error);
    }
});

// =====================================
// RECEIVE ICE CANDIDATES
// =====================================

socket.on("video-candidate", async candidate => {

    if (!isMatched) return;

    try {

        if (
            peerConnection &&
            peerConnection.remoteDescription
        ) {
            await peerConnection.addIceCandidate(
                new RTCIceCandidate(candidate)
            );
        } else {
            pendingCandidates.push(candidate);
        }

    } catch (error) {

        console.error("ICE candidate error:", error);
    }
});

// =====================================
// TEXT CHAT
// =====================================

function sendMessage() {

    const message = messageInput.value.trim();

    if (
        !isMatched ||
        !isVideoConnected ||
        !peerConnection ||
        !message
    ) {
        return;
    }

    const iceState = peerConnection.iceConnectionState;

    if (
        iceState !== "connected" &&
        iceState !== "completed"
    ) {
        return;
    }

    const submittedMessage = message;

    sendBtn.disabled = true;

    socket.emit("send-message", submittedMessage, response => {

        if (!response || !response.ok) {

            sendBtn.disabled = !isVideoConnected;

            if (response?.reason === "rate-limit") {
                setStatus("rateLimited");
            }

            return;
        }

        if (!isMatched) return;

        showMessage(
            submittedMessage,
            "You",
            response.timestamp
        );

        messageInput.value = "";

        stopTyping();

        setStatus("connected");

        sendBtn.disabled = !isVideoConnected;

        messageInput.focus();
    });
}

sendBtn.addEventListener("click", sendMessage);

messageInput.addEventListener("keydown", event => {

    if (event.key === "Enter") {
        event.preventDefault();
        sendMessage();
    }
});

// Receive messages from stranger.
socket.on("chat-message", payload => {

    if (!isMatched || !isVideoConnected) return;

    const message =
        typeof payload === "string"
            ? payload
            : payload?.text;

    const timestamp =
        typeof payload === "string"
            ? Date.now()
            : payload?.timestamp;

    if (typeof message !== "string") return;

    showMessage(message, "Stranger", timestamp);
});

// Message rate limit notification.
socket.on("message-rate-limited", () => {

    setStatus("rateLimited");
});

// =====================================
// RESET CHAT
// =====================================

function resetChat(stopCamera = false) {

    stopTyping();

    isMatched = false;
    isSearching = false;
    isCancellingSearch = false;

    isInitiator = false;

    partnerVideoReady = false;
    offerCreated = false;

    hideSearchPanel();
    hideTypingIndicator();

    updateRemoteMediaStatus(null);

    closePeerConnection();

    // Stop local media only when requested.
    if (stopCamera) {
        stopLocalCamera();
    }

    setSafetyEnabled(false);
    setChatEnabled(false);

    startBtn.disabled = false;
    nextBtn.disabled = true;

    messageInput.value = "";

    updateMediaButtons();
}

// =====================================
// NEXT STRANGER
// =====================================

nextBtn.addEventListener("click", () => {

    if (!isMatched || !socket.connected) return;

    // Close previous connection but keep local media.
    resetChat(false);

    clearChat();

    isSearching = true;

    startBtn.disabled = true;

    setStatus("waiting");

    showSearchPanel();

    socket.emit("next-stranger");
});

// =====================================
// END CHAT
// =====================================

endChatBtn.addEventListener("click", () => {

    if (!isMatched) return;

    socket.emit("end-chat");

    resetChat(true);

    clearChat();

    setStatus("ended");
});

// =====================================
// PARTNER LEFT
// =====================================

socket.on("partner-left", () => {

    resetChat(false);

    clearChat();

    setStatus("disconnected");
});

// =====================================
// CHAT ENDED
// =====================================

socket.on("chat-ended", () => {

    resetChat(true);

    clearChat();

    setStatus("ended");
});

// =====================================
// REPORT USER
// =====================================

reportBtn.addEventListener("click", () => {

    if (!isMatched) return;

    const reason = prompt(
        "Why are you reporting this user?\n\n" +
        "1. Inappropriate behaviour\n" +
        "2. Harassment or bullying\n" +
        "3. Nudity or sexual content\n" +
        "4. Spam or scam\n" +
        "5. Other\n\n" +
        "Enter a number from 1 to 5:"
    );

    const reasons = {
        "1": "Inappropriate behaviour",
        "2": "Harassment or bullying",
        "3": "Nudity or sexual content",
        "4": "Spam or scam",
        "5": "Other"
    };

    if (!reason) return;

    if (!reasons[reason]) {
        alert("Please enter a number from 1 to 5.");
        return;
    }

    socket.emit("report-user", reasons[reason]);
});

socket.on("report-received", () => {
    alert("Thank you. Your report has been received.");
});

socket.on("report-rate-limited", () => {
    alert(t("reportLimited"));
});

// =====================================
// BLOCK USER
// =====================================

blockBtn.addEventListener("click", () => {

    if (!isMatched) return;

    const confirmed = confirm(
        "Are you sure you want to block this user?"
    );

    if (!confirmed) return;

    socket.emit("block-user");

    resetChat(true);

    clearChat();

    setStatus("blocked");
});

socket.on("block-confirmed", () => {
    alert("User blocked successfully.");
});

socket.on("partner-blocked", () => {

    resetChat(false);

    clearChat();

    setStatus("disconnected");
});

// =====================================
// SOCKET CONNECTION STATUS
// =====================================

socket.on("disconnect", () => {

    if (isMatched || isSearching || isCancellingSearch) {

        resetChat(false);

        clearChat();
    }

    setStatus("socketDisconnected");
});

socket.on("connect", () => {

    console.log("MEETON Socket.IO connected:", socket.id);

    if (!isMatched && !isSearching) {
        setStatus("find");
    }
});

// Show useful connection errors in the browser console.
socket.on("connect_error", error => {

    console.error(
        "MEETON Socket.IO connection error:",
        error.message
    );

    setStatus("socketDisconnected");
});

// =====================================
// INITIAL SETTINGS
// =====================================

setChatEnabled(false);
setSafetyEnabled(false);

startBtn.disabled = false;
nextBtn.disabled = true;

hideSearchPanel();
hideTypingIndicator();
updateRemoteMediaStatus(null);

updateLanguage();
updateMediaButtons();

setStatus("find");

// =====================================
// INITIALIZE ANONYMOUS USER SESSION
// =====================================

async function initializeAnonymousSession() {

    try {

        console.log("Initializing MEETON anonymous session...");

        const response = await fetch("/api/identity", {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store"
        });

        if (!response.ok) {
            throw new Error(
                `Identity initialization failed: HTTP ${response.status}`
            );
        }

        const data = await response.json();

        if (!data.ok) {
            throw new Error(
                "Anonymous identity could not be initialized."
            );
        }

        console.log("MEETON anonymous identity initialized.");

        // Connect Socket.IO only after the browser receives
        // its anonymous identity cookie.
        socket.connect();

    } catch (error) {

        console.error(
            "MEETON anonymous session initialization failed:",
            error
        );

        setStatus("socketDisconnected");

        // Keep Socket.IO disconnected.
        // The user can refresh after the server problem is fixed.
    }
}

// Start anonymous identity initialization.
initializeAnonymousSession();
