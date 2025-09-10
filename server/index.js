import express from 'express';
import dotenv from 'dotenv';
import OpenAI from 'openai';

dotenv.config();

const app = express();
app.use(express.json());
app.use(express.static('public'));

const hasKey = Boolean(process.env.OPENAI_API_KEY);
console.log('OPENAI_API_KEY present:', hasKey);
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// Issues ephemeral credentials for the browser to start a WebRTC session
app.post('/session', async (req, res) => {
  try {
    console.log('Creating realtime client secret…');
    const secret = await openai.realtime.clientSecrets.create({
      session: {
        type: 'realtime',
        model: 'gpt-realtime',
        instructions:
          'Mluv pouze česky. Odpovídej stručně a přirozeně. Jsi přátelský hlasový asistent.',
        audio: {
          input: { turn_detection: { type: 'server_vad' } },
          output: { voice: 'cedar' },
        },
        // Include text so the data channel can stream textual deltas for chat UI
        output_modalities: ['audio', 'text'],
      },
    });
    console.log('Client secret created, expires_at:', secret.expires_at);

    res.json({
      model: secret.session?.model || 'gpt-realtime',
      client_secret: secret.value,
      expires_at: secret.expires_at,
      ice_servers: [{ urls: ['stun:stun.l.google.com:19302'] }],
    });
  } catch (err) {
    const msg = err?.message || (typeof err === 'string' ? err : JSON.stringify(err));
    console.error('Failed to create realtime session:', err?.status, msg);
    res.status(500).json({ error: 'Failed to create realtime session', details: msg });
  }
});

// Minimal debug route: try creating a client secret with minimal config
app.post('/session-min', async (req, res) => {
  try {
    console.log('Creating minimal realtime client secret…');
    const secret = await openai.realtime.clientSecrets.create({
      session: {
        type: 'realtime',
        model: 'gpt-realtime',
      },
    });
    res.json({ model: secret.session?.model, client_secret: secret.value, expires_at: secret.expires_at });
  } catch (err) {
    const msg = err?.message || (typeof err === 'string' ? err : JSON.stringify(err));
    console.error('Failed to create minimal session:', err?.status, msg);
    res.status(500).json({ error: 'Failed to create minimal session', details: msg });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
