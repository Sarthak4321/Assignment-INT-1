import { classifyText } from '../services/classificationService.js';

/**
 * Creates the classification controller with optional service injection for testing.
 * Strictly handles HTTP request/response mapping with zero business or AI logic.
 *
 * @param {object} [deps]
 * @param {typeof classifyText} [deps.classifyTextFn]
 */
export function createClassificationController(deps = {}) {
  const classify = deps.classifyTextFn ?? classifyText;

  return {
    async handleClassify(req, res, next) {
      try {
        const { text } = req.validatedBody;
        const result = await classify(text);

        return res.status(200).json({
          success: true,
          data: {
            original_text: result.original_text,
            category: result.category,
            confidence: result.confidence,
            processing_time_ms: result.processing_time_ms,
          },
          timestamp: new Date().toISOString(),
        });
      } catch (error) {
        return next(error);
      }
    },
  };
}

export const classificationController = createClassificationController();
