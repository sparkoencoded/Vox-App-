/**
 * Audio encoding and text extraction utilities for VoxAI
 */

import { Mp3Encoder } from '@breezystack/lamejs';

/**
 * Checks if binary data has a RIFF WAVE header
 */
export function isWavHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  return (
    bytes[0] === 0x52 && // 'R'
    bytes[1] === 0x49 && // 'I'
    bytes[2] === 0x46 && // 'F'
    bytes[3] === 0x46 && // 'F'
    bytes[8] === 0x57 && // 'W'
    bytes[9] === 0x41 && // 'A'
    bytes[10] === 0x56 && // 'V'
    bytes[11] === 0x45    // 'E'
  );
}

/**
 * Wraps raw 16-bit linear PCM little-endian audio bytes (e.g. from Gemini TTS)
 * into a standard, fully compliant RIFF WAV Blob.
 */
export function rawPcmToWav(
  pcmBytes: Uint8Array, 
  sampleRate = 24000, 
  numChannels = 1
): Blob {
  // If it already has a RIFF WAV header, return as WAV Blob directly
  if (isWavHeader(pcmBytes)) {
    return new Blob([pcmBytes as BlobPart], { type: 'audio/wav' });
  }

  const bitDepth = 16;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataLength = pcmBytes.length;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  // RIFF header
  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeString(view, 8, 'WAVE');

  // fmt subchunk
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // Subchunk1Size (16 for PCM)
  view.setUint16(20, 1, true);  // AudioFormat (1 for PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);

  // data subchunk
  writeString(view, 36, 'data');
  view.setUint32(40, dataLength, true);

  // Copy raw PCM samples
  const uint8View = new Uint8Array(buffer, 44);
  uint8View.set(pcmBytes);

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Encodes raw 16-bit linear PCM audio into a standard MP3 Blob using LAME MP3 Encoder
 */
export function rawPcmToMp3(
  pcmBytes: Uint8Array,
  sampleRate = 24000,
  numChannels = 1,
  kbps = 128
): Blob {
  // Handle byte alignment for Int16Array
  let pcmData = pcmBytes;
  if (isWavHeader(pcmBytes)) {
    // Strip 44-byte WAV header if present
    pcmData = pcmBytes.subarray(44);
  }

  // Ensure length is an even number of bytes for 16-bit samples
  const alignedLength = pcmData.byteLength - (pcmData.byteLength % 2);
  const int16Samples = new Int16Array(
    pcmData.buffer,
    pcmData.byteOffset,
    alignedLength / 2
  );

  const encoder = new Mp3Encoder(numChannels, sampleRate, kbps);
  const mp3Chunks: Uint8Array[] = [];
  const chunkSize = 1152;

  for (let i = 0; i < int16Samples.length; i += chunkSize) {
    const chunk = int16Samples.subarray(i, i + chunkSize);
    const mp3Buffer = encoder.encodeBuffer(chunk);
    if (mp3Buffer && mp3Buffer.length > 0) {
      mp3Chunks.push(new Uint8Array(mp3Buffer));
    }
  }

  const flushBuffer = encoder.flush();
  if (flushBuffer && flushBuffer.length > 0) {
    mp3Chunks.push(new Uint8Array(flushBuffer));
  }

  return new Blob(mp3Chunks as BlobPart[], { type: 'audio/mp3' });
}

/**
 * Converts an AudioBuffer into a valid RIFF WAV Blob (16-bit PCM)
 */
export function audioBufferToWav(buffer: AudioBuffer): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const format = 1; // PCM
  const bitDepth = 16;
  
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  
  const length = buffer.length * numChannels * bytesPerSample;
  const wavBuffer = new ArrayBuffer(44 + length);
  const view = new DataView(wavBuffer);
  
  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + length, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, format, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeString(view, 36, 'data');
  view.setUint32(40, length, true);
  
  let offset = 44;
  const channels: Float32Array[] = [];
  for (let i = 0; i < numChannels; i++) {
    channels.push(buffer.getChannelData(i));
  }
  
  for (let i = 0; i < buffer.length; i++) {
    for (let channel = 0; channel < numChannels; channel++) {
      let sample = channels[channel][i];
      sample = Math.max(-1, Math.min(1, sample));
      const intSample = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
      view.setInt16(offset, intSample, true);
      offset += 2;
    }
  }
  
  return new Blob([view], { type: 'audio/wav' });
}

function writeString(view: DataView, offset: number, string: string) {
  for (let i = 0; i < string.length; i++) {
    view.setUint8(offset + i, string.charCodeAt(i));
  }
}

/**
 * Universal safe converter from any Audio Blob (raw PCM, WAV, MP3, WebM) to either MP3 or WAV
 */
export async function convertBlobToAudioFormat(
  audioBlob: Blob,
  targetFormat: 'mp3' | 'wav',
  defaultSampleRate = 24000
): Promise<Blob> {
  const arrayBuffer = await audioBlob.arrayBuffer();
  const uint8Bytes = new Uint8Array(arrayBuffer);

  // If already WAV and target is WAV
  if (isWavHeader(uint8Bytes)) {
    if (targetFormat === 'wav') {
      return audioBlob;
    }
    // Extract sample rate from WAV header (bytes 24-27)
    const view = new DataView(arrayBuffer);
    const sampleRate = view.getUint32(24, true) || defaultSampleRate;
    const numChannels = view.getUint16(22, true) || 1;
    return rawPcmToMp3(uint8Bytes, sampleRate, numChannels);
  }

  // If raw linear PCM without WAV header (e.g. directly from Gemini TTS)
  if (audioBlob.type === 'audio/pcm' || audioBlob.type === 'audio/mp3') {
    if (targetFormat === 'wav') {
      return rawPcmToWav(uint8Bytes, defaultSampleRate, 1);
    } else {
      return rawPcmToMp3(uint8Bytes, defaultSampleRate, 1);
    }
  }

  // For other audio containers (WebM, OGG), attempt standard Web Audio decode
  try {
    const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
    const audioBuffer = await audioContext.decodeAudioData(arrayBuffer.slice(0));
    await audioContext.close();

    if (targetFormat === 'wav') {
      return audioBufferToWav(audioBuffer);
    } else {
      const channel = audioBuffer.getChannelData(0);
      const int16 = new Int16Array(channel.length);
      for (let i = 0; i < channel.length; i++) {
        const s = Math.max(-1, Math.min(1, channel[i]));
        int16[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
      }
      const encoder = new Mp3Encoder(1, audioBuffer.sampleRate, 128);
      const mp3Buf = encoder.encodeBuffer(int16);
      const flushBuf = encoder.flush();
      const chunks: Uint8Array[] = [];
      if (mp3Buf.length) chunks.push(new Uint8Array(mp3Buf));
      if (flushBuf.length) chunks.push(new Uint8Array(flushBuf));
      return new Blob(chunks as BlobPart[], { type: 'audio/mp3' });
    }
  } catch (error) {
    console.warn("Web Audio decode fallback to raw PCM parser:", error);
    // Fallback: treat as raw PCM
    if (targetFormat === 'wav') {
      return rawPcmToWav(uint8Bytes, defaultSampleRate, 1);
    } else {
      return rawPcmToMp3(uint8Bytes, defaultSampleRate, 1);
    }
  }
}

/**
 * Backward-compatible helper for WAV conversion
 */
export async function convertBlobToWav(audioBlob: Blob): Promise<Blob> {
  return convertBlobToAudioFormat(audioBlob, 'wav');
}

/**
 * Reads text content from uploaded files (txt, md, json, csv, etc.)
 */
export async function extractTextFromFile(file: File): Promise<{ text: string; name: string; size: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result;
      if (typeof content === 'string') {
        resolve({
          text: content.trim(),
          name: file.name,
          size: file.size,
        });
      } else {
        reject(new Error('Failed to read file as text'));
      }
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

