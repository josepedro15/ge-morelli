import { google } from '@ai-sdk/google';

// Reliable model versions (nomes oficiais da API v1beta)
export const GEMINI_2_5_PRO = 'gemini-2.5-pro';
export const GEMINI_2_5_FLASH = 'gemini-2.5-flash';
export const GEMINI_3_FLASH_PREVIEW = 'gemini-3-flash-preview';

// Fallback list: estáveis primeiro, depois preview
const MODEL_PRIORITY = [
    GEMINI_2_5_FLASH,
    GEMINI_2_5_PRO,
    GEMINI_3_FLASH_PREVIEW
];

export function getGeminiModel(modelName: string = GEMINI_2_5_PRO) {
    // Return the model instance directly
    return google(modelName);
}

export const fallbackModels = MODEL_PRIORITY;
