import { config } from '../lib/config.js';
/** Runtime AI kill switch (A15-AI). Starts from AI_ENABLED env; admins can flip it without a redeploy. */
export const aiState = { enabled: config.aiEnabled, promptVersion: process.env.AI_PROMPT_VERSION ?? '2.0.0' };
