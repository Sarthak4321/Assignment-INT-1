import { Router } from 'express';
import { validateClassifyRequest } from '../validators/classifyValidator.js';
import { createClassificationController } from '../controllers/classificationController.js';

/**
 * Declarative router linking payload validation middleware to controller handlers.
 *
 * @param {object} [deps] - Optional controller/service dependencies for integration tests.
 * @returns {import('express').Router}
 */
export function createClassificationRouter(deps = {}) {
  const router = Router();
  const controller = createClassificationController(deps);

  router.post('/classify', validateClassifyRequest, controller.handleClassify);

  return router;
}

export default createClassificationRouter();
