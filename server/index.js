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
    console.log('[DEBUG] Creating realtime client secret…');
    const sessionConfig = {
      session: {
        type: 'realtime',
        model: 'gpt-realtime',
        instructions:
          'Mluv pouze česky. Odpovídej stručně a přirozeně. Jsi přátelský hlasový asistent.',
        audio: {
          input: { turn_detection: { type: 'server_vad' } },
          output: { voice: 'cedar' },
        },
        // Include text modality to enable streaming text output
        output_modalities: ['audio', 'text'],
      },
    };
    console.log('[DEBUG] Session configuration:', JSON.stringify(sessionConfig, null, 2));
    
    const secret = await openai.realtime.clientSecrets.create(sessionConfig);
    console.log('[DEBUG] Client secret created successfully');
    console.log('[DEBUG] Secret expires_at:', secret.expires_at);
    console.log('[DEBUG] Session model:', secret.session?.model);
    console.log('[DEBUG] Session output_modalities:', secret.session?.output_modalities);

    const response = {
      model: secret.session?.model || 'gpt-realtime',
      client_secret: secret.value,
      expires_at: secret.expires_at,
      ice_servers: [{ urls: ['stun:stun.l.google.com:19302'] }],
    };
    console.log('[DEBUG] Sending response:', JSON.stringify(response, null, 2));
    res.json(response);
  } catch (err) {
    const msg = err?.message || (typeof err === 'string' ? err : JSON.stringify(err));
    console.error('[DEBUG] Failed to create realtime session:', err?.status, msg);
    console.error('[DEBUG] Full error object:', err);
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
