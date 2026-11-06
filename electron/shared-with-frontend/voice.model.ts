export interface VoiceResult {
  text?: string;
  error?: 'SETUP' | 'AUDIO' | 'BUSY' | 'RECOGNITION';
}
