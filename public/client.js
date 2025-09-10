const startBtn = document.getElementById('start');
const stopBtn = document.getElementById('stop');
const statusEl = document.getElementById('status');
const remoteAudio = document.getElementById('remote');

let pc;
let micStream;
let dataChannel;

function setStatus(text) { statusEl.textContent = text; }

async function start() {
  try {
    setStatus('inicializace…');
    startBtn.disabled = true;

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
    pc.onconnectionstatechange = () => setStatus(pc.connectionState);

    // 3) Add microphone track
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    micStream.getTracks().forEach((t) => pc.addTrack(t, micStream));

    // 4) Data channel for events (not required for basic audio)
    dataChannel = pc.createDataChannel('oai-events');
    dataChannel.onmessage = (e) => {
      // For debugging: console.log('event', e.data);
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

    setStatus('připojeno');
    stopBtn.disabled = false;
  } catch (err) {
    console.error(err);
    setStatus('chyba: ' + (err?.message || err));
    startBtn.disabled = false;
  }
}

async function stop() {
  stopBtn.disabled = true;
  try {
    if (dataChannel) dataChannel.close();
    if (pc) pc.close();
    if (micStream) micStream.getTracks().forEach((t) => t.stop());
    setStatus('odpojeno');
  } finally {
    startBtn.disabled = false;
  }
}

startBtn.addEventListener('click', start);
stopBtn.addEventListener('click', stop);
