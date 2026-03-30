import { google } from '@ai-sdk/google';

// Reliable model versions (nomes oficiais da API v1beta)
export const GEMINI_2_5_PRO = 'gemini-2.5-pro';
export const GEMINI_2_5_FLASH = 'gemini-2.5-flash';
export const GEMINI_3_FLASH_PREVIEW = 'gemini-3-flash-preview';

/** Mesmo ID que o primeiro item de `fallbackModels` (chat). Para `@google/generative-ai` ou REST `models/{id}:generateContent`. */
export const PRIMARY_GEMINI_MODEL_ID = GEMINI_2_5_FLASH;

// Fallback list: estáveis primeiro, depois preview.
// IDs inválidos (ex. gemini-3.0-flash) geram erro na API; use apenas nomes retornados por ListModels.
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
