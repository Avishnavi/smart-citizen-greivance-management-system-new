import type { ComplaintCategory, Department } from '../types';
import { delay } from './api';

// Department mapping based on category (UI lookup utility)
export const CATEGORY_DEPARTMENT_MAP: Record<ComplaintCategory, Department> = {
  Pothole: 'Road Maintenance Department',
  'Water Supply': 'Water & Sewerage Board',
  Drainage: 'Water & Sewerage Board',
  Streetlight: 'Electricity & Lighting Department',
  Garbage: 'Solid Waste Management',
  Traffic: 'Traffic & Transport Department',
  'Stray Animals': 'Public Health & Sanitation',
  'Tree Fall': 'Horticulture & Parks',
  'Illegal Construction': 'Town Planning & Enforcement',
  'Air & Noise': 'Public Health & Sanitation',
  Other: 'Public Health & Sanitation',
};

// Haversine distance formula in meters (UI helper)
export function calculateHaversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371e3; // metres
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.round(R * c);
}

/**
 * Browser Speech-to-Text Transcript Wrapper (Phase 1)
 * Returns the exact speech transcript captured locally via Web Speech API.
 * Server-side Whisper / audio persistence is scoped for Phase 2.
 */
export async function transcribeAudio(
  audioBlob: Blob | string,
  realTranscript?: string
): Promise<{ text: string; confidence: number; durationSeconds: number }> {
  await delay(250);

  if (realTranscript && realTranscript.trim().length > 0) {
    return {
      text: realTranscript.trim(),
      confidence: 0.97,
      durationSeconds: typeof audioBlob === 'string' ? 6 : 8,
    };
  }

  return {
    text: '(Could not transcribe audio in browser. Please type your complaint in the text field.)',
    confidence: 0,
    durationSeconds: typeof audioBlob === 'string' ? 6 : 8,
  };
}
