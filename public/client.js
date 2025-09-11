const startBtn = document.getElementById('start');
const stopBtn = document.getElementById('stop');
const statusEl = document.getElementById('status');
const remoteAudio = document.getElementById('remote');
const chatEl = document.getElementById('chat');

let pc;
let micStream;
let dataChannel;
let recognition;
let recActive = false;
let currentUserMessageId = null;

const msgBuffers = new Map();

function generateMessageId() {
  return 'msg_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
}

function bubbleClasses(role) {
  return role === 'user'
    ? 'bg-emerald-600 text-white rounded-2xl px-3 py-2 shadow-sm'
    : 'bg-white text-slate-900 rounded-2xl px-3 py-2 shadow-sm border border-slate-200';
}

function ensureMsgEl(role, id) {
  let li = chatEl.querySelector(`li[data-id="${id}"]`);
  if (!li) {
    li = document.createElement('li');
    li.dataset.id = id;
    li.className = `flex ${role === 'user' ? 'justify-end' : 'justify-start'}`;
    const bubble = document.createElement('div');
    bubble.className = `max-w-[85%] whitespace-pre-wrap text-sm ${bubbleClasses(role)}`;
    li.appendChild(bubble);
    chatEl.appendChild(li);
  }
  return li;
}

function updateMsg(role, id, text, finalize = false, isDelta = false) {
  let buf = msgBuffers.get(id);
  if (!buf) { 
    buf = { role, text: '' }; 
    msgBuffers.set(id, buf); 
  }
  buf.text = isDelta ? (buf.text + text) : text;
  const li = ensureMsgEl(role, id);
  const bubble = li.firstChild;
  bubble.className = `max-w-[85%] whitespace-pre-wrap text-sm ${bubbleClasses(role)}`;
  bubble.textContent = buf.text.trim();
  if (finalize) li.dataset.final = '1';
  chatEl.scrollTop = chatEl.scrollHeight;
}

function setStatus(text) { statusEl.textContent = text; }

function setStatusBadge(state) {
  setStatus(state);
  const cls = statusEl.classList;
  cls.remove('bg-emerald-50','text-emerald-700','border-emerald-200','bg-amber-50','text-amber-700','border-amber-200','bg-rose-50','text-rose-700','border-rose-200');
  if (state === 'connected' || state === 'připojeno') cls.add('bg-emerald-50','text-emerald-700','border-emerald-200');
  else if (state === 'connecting' || state === 'inicializace…') cls.add('bg-amber-50','text-amber-700','border-amber-200');
  else if (state === 'disconnected' || state === 'odpojeno' || state.startsWith('chyba')) cls.add('bg-rose-50','text-rose-700','border-rose-200');
}

function startRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  recognition = new SR();
  recognition.lang = 'cs-CZ';
  recognition.continuous = false; // Change to false to get clean session boundaries
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  recognition.onresult = (e) => {
    // Build current transcript from results
    let currentTranscript = '';
    let hasFinalized = false;
    
    for (let i = 0; i < e.results.length; i++) {
      const result = e.results[i];
      currentTranscript += result[0].transcript;
      if (result.isFinal) {
        hasFinalized = true;
      }
    }
    
    if (currentTranscript.trim()) {
      // Create new message ID if we don't have one for this speech session
      if (!currentUserMessageId) {
        currentUserMessageId = generateMessageId();
      }
      
      // Replace the entire message content with current transcript
      updateMsg('user', currentUserMessageId, currentTranscript, hasFinalized, false);
      
      // Clear the current message ID when all speech is finalized
      if (hasFinalized) {
        currentUserMessageId = null;
      }
    }
  };
  recognition.onend = () => { 
    // Clear current message ID when recognition ends and restart after short delay
    currentUserMessageId = null;
    if (recActive) {
      setTimeout(() => {
        if (recActive) {
          try { recognition.start(); } catch {}
        }
      }, 300); // Brief delay to ensure clean restart
    }
  };
  try { recognition.start(); recActive = true; } catch {}
}

function stopRecognition() {
  recActive = false;
  try { recognition && recognition.stop(); } catch {}
}

// Handle text streaming: replace content entirely to avoid duplicates
function handleStreamingText(role, id, text) {
  if (!text) return;
  // Always replace the entire content to prevent duplication
  updateMsg(role, id, text, false, false);
}

async function start() {
  try {
    setStatusBadge('inicializace…');
    startBtn.disabled = true;
    chatEl.innerHTML = '';

    // 1) Get ephemeral session from our server
    const sessRes = await fetch('/session', { method: 'POST' });
    if (!sessRes.ok) {
      const text = await sessRes.text();
      let msg = text;
      try {
        const j = JSON.parse(text);
        msg = j.error || text;
        if (j.details) {
          msg += ' — ' + (typeof j.details === 'string' ? j.details : JSON.stringify(j.details));
        }
      } catch {}
      throw new Error('Session fetch failed: ' + msg);
    }
    const session = await sessRes.json();
    const { client_secret, model, ice_servers } = session;
    if (!client_secret) throw new Error('No client_secret in session');

    // 2) Prepare WebRTC
    pc = new RTCPeerConnection({ iceServers: ice_servers || [] });
    pc.addTransceiver('audio');

    // Play remote audio
    pc.ontrack = (event) => {
      remoteAudio.srcObject = event.streams[0];
    };

    // (optional) basic logging
    pc.onconnectionstatechange = () => setStatusBadge(pc.connectionState);

    // 3) Add microphone track
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    micStream.getTracks().forEach((t) => pc.addTrack(t, micStream));

    // 4) Data channel for events (not required for basic audio)
    dataChannel = pc.createDataChannel('oai-events');
    dataChannel.onopen = () => startRecognition();
    dataChannel.onclose = () => stopRecognition();
    dataChannel.onmessage = (e) => {
      try {
        const evt = JSON.parse(e.data);
        const type = evt.type || '';
        
        if (type.includes('response.output_text.delta')) {
          const id = (evt.response && evt.response.id) || evt.response_id || 'assistant-current';
          const delta = evt.delta || evt.text || evt.value || '';
          // For deltas, append to existing content
          updateMsg('assistant', id, delta, false, true);
        } else if (type.includes('response.output_audio_transcript.delta')) {
          // Handle audio transcript streaming (actual streaming events we're receiving)
          const id = (evt.response && evt.response.id) || evt.response_id || 'assistant-current';
          const delta = evt.delta || '';
          // For deltas, append to existing content
          updateMsg('assistant', id, delta, false, true);
        } else if (type.includes('response.output_audio_transcript.done')) {
          // Handle complete audio transcript
          const id = (evt.response && evt.response.id) || evt.response_id || 'assistant-current';
          const text = evt.transcript || '';
          // Replace with final complete transcript
          updateMsg('assistant', id, text, true, false);
        } else if (type.includes('response.output_text') && !type.includes('delta')) {
          const id = (evt.response && evt.response.id) || evt.response_id || 'assistant-current';
          const text = evt.text || evt.value || '';
          // For full text updates, replace content entirely
          handleStreamingText('assistant', id, text);
        } else if (type.includes('response.completed') || type.includes('response.done')) {
          const id = (evt.response && evt.response.id) || evt.response_id || 'assistant-current';
          // Just mark as finalized without clearing the text
          const buf = msgBuffers.get(id);
          if (buf) {
            updateMsg('assistant', id, buf.text, true, false);
          }
        } else if (type.includes('input_audio_buffer.speech_started')) {
          // Reset current user message ID when new speech starts
          currentUserMessageId = null;
        } else if (type.includes('input_transcription.delta') || type.includes('input_text.delta')) {
          const id = (evt.item && evt.item.id) || evt.transcript_id || 'user-current';
          const text = evt.text || evt.delta || '';
          // Replace user transcript with latest string to avoid duplicates
          handleStreamingText('user', id, text);
        } else if (type.includes('input_transcription.completed') || type.includes('input_text.completed')) {
          const id = (evt.item && evt.item.id) || evt.transcript_id || 'user-current';
          updateMsg('user', id, '', true, false);
        }
        // Removed verbose logging for cleaner console
      } catch (err) {
        console.error(`Error processing data channel message:`, err);
      }
    };

    // 5) Create SDP offer
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    // 6) Exchange SDP with OpenAI Realtime API using the ephemeral token
    const url = `https://api.openai.com/v1/realtime/calls?model=${encodeURIComponent(model || 'gpt-realtime')}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${client_secret}`,
        'Content-Type': 'application/sdp',
        Accept: 'application/sdp',
      },
      body: offer.sdp,
    });
    if (!resp.ok) {
      const t = await resp.text().catch(() => '');
      throw new Error(`SDP exchange failed (${resp.status}): ${t || 'no body'}`);
    }
    const answerSdp = await resp.text();
    await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });

    setStatusBadge('připojeno');
    stopBtn.disabled = false;
  } catch (err) {
    console.error(err);
    setStatusBadge('chyba: ' + (err?.message || err));
    startBtn.disabled = false;
  }
}

async function stop() {
  stopBtn.disabled = true;
  try {
    if (dataChannel) dataChannel.close();
    if (pc) pc.close();
    if (micStream) micStream.getTracks().forEach((t) => t.stop());
    stopRecognition();
    setStatusBadge('odpojeno');
  } finally {
    startBtn.disabled = false;
  }
}

startBtn.addEventListener('click', start);
stopBtn.addEventListener('click', stop);
