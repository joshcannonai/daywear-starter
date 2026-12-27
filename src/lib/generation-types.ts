export const GENERATION_RECIPE_VERSION = 'seedream4-daywear-20261021-target-views-v3';
/** Shared wire contract; provider credentials and raw predictions stay on the server. */
export type GenerationStatus = 'starting' | 'processing' | 'succeeded' | 'failed' | 'canceled';

export interface GenerationGarment {
  id: string;
  name: string;
  category: string;
  color: string;
  material: string;
  image: string;
  backImage?: string;
  sourceImage?: string;
  imageAngle?: number;
  imageEstimated?: boolean;
}

export interface GenerationRequest {
  mode?: 'outfit' | 'garment-angles' | 'inspiration-try-on';
  inspirationImage?: string;
  angle: number;
  references: string[];
  garments: GenerationGarment[];
  continuityImage?: string;
}

export interface GenerationResult {
  id: string;
  status: GenerationStatus;
  hasOutput?: boolean;
  error?: string;
}

export interface GenerationConfiguration {
  configured: boolean;
  disabledReason?: string;
  provider: 'replicate';
  model: 'bytedance/seedream-4';
}

export interface GenerationError {
  error: string;
}
