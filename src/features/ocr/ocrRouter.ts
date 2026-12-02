import { ContactSource, OcrRawResult, ParsedContactDraft } from '../contacts/types';
import { parseContactInput } from '../parser/contactParser';
import { runMlKitOcr } from './mlkit';
import { isTeluguPackDownloaded, runTesseractOcr } from './tesseract';
import { logOcrTelemetry, runCloudOcrWithConsent } from './cloudFallback';

export interface OcrPipelineOutcome {
  draft: ParsedContactDraft;
  rawResult: OcrRawResult;
  needsRetryTip?: 'dark' | 'blurry';
  needsTeluguPackPrompt?: boolean;
  offerCloudFallback?: boolean;
  quotaExhausted?: boolean;
}

/**
 * Free-Only OCR Router:
 * 1. ML Kit on-device (primary — Latin + Devanagari + QR on card, offline, free)
 * 2. Tesseract on-device (fallback — when Telugu script detected or ML Kit empty/low confidence)
 * 3. Cloud (last resort ONLY — when both on-device engines fail AND user explicitly agrees)
 */
export async function executeFreeOcrPipeline(
  imageUri: string,
  source: ContactSource = 'camera'
): Promise<OcrPipelineOutcome> {
  // 1. Primary: ML Kit on-device
  const mlkitResult = await runMlKitOcr(imageUri);
  let bestResult: OcrRawResult = mlkitResult;
  let draft = parseContactInput(mlkitResult, source);

  const mlkitHasGoodData =
    draft.phones.length > 0 ||
    draft.emails.length > 0 ||
    mlkitResult.rawText.trim().length >= 18;

  const teluguDetected = Boolean(mlkitResult.detectedScripts?.telugu);
  const mlkitLowConfidence =
    mlkitResult.avgConfidence > 0 && mlkitResult.avgConfidence < 0.45;

  // Check dark / blurry capture hint
  let needsRetryTip: 'dark' | 'blurry' | undefined;
  if (!mlkitHasGoodData && mlkitResult.imageMetrics) {
    if (mlkitResult.imageMetrics.isDark) needsRetryTip = 'dark';
    else if (mlkitResult.imageMetrics.isBlurry) needsRetryTip = 'blurry';
  }

  let needsTeluguPackPrompt = false;

  // 2. Fallback: Tesseract on-device (Telugu or ML Kit weak/empty)
  if (teluguDetected || !mlkitHasGoodData || mlkitLowConfidence) {
    const packReady = await isTeluguPackDownloaded();
    if (!packReady && teluguDetected) {
      needsTeluguPackPrompt = true;
    } else if (packReady) {
      try {
        const tessResult = await runTesseractOcr(imageUri, 'tel');
        if (tessResult.rawText.trim().length > mlkitResult.rawText.trim().length) {
          const combinedRaw = [mlkitResult.rawText, tessResult.rawText]
            .filter(Boolean)
            .join('\n');
          bestResult = {
            ...tessResult,
            rawText: combinedRaw,
            blocks: mlkitResult.blocks,
          };
          draft = parseContactInput(bestResult, source);
        }
      } catch {
        // Keep ML Kit result
      }
    }
  }

  const finalHasData =
    draft.phones.length > 0 || draft.name.length >= 2 || draft.emails.length > 0;

  const scriptsTag = [
    mlkitResult.detectedScripts?.latin ? 'latin' : '',
    mlkitResult.detectedScripts?.devanagari ? 'devanagari' : '',
    teluguDetected ? 'telugu' : '',
  ]
    .filter(Boolean)
    .join(',');

  // Fire-and-forget accuracy telemetry (engine only, zero image data)
  logOcrTelemetry({
    engine: bestResult.engine,
    success: finalHasData,
    durationMs: Math.round(bestResult.durationMs || 0),
    scripts: scriptsTag || 'unknown',
  });

  return {
    draft,
    rawResult: bestResult,
    needsRetryTip,
    needsTeluguPackPrompt,
    offerCloudFallback: !finalHasData,
  };
}

export async function runConsentedCloudOcrFallback(
  imageUri: string,
  source: ContactSource = 'camera'
): Promise<OcrPipelineOutcome> {
  const cloudRes = await runCloudOcrWithConsent(imageUri, 'google');
  const draft = parseContactInput(cloudRes, source);
  const success = draft.phones.length > 0 || draft.name.length >= 2 || draft.emails.length > 0;

  logOcrTelemetry({
    engine: 'cloud',
    success,
    durationMs: Math.round(cloudRes.durationMs || 0),
    scripts: 'cloud',
  });

  return {
    draft,
    rawResult: cloudRes,
    quotaExhausted: cloudRes.quotaExhausted,
  };
}
