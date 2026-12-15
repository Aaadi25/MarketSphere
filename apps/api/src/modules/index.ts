import type { Router } from 'express';
import { cartRouter } from './cart.js';
import { ordersRouter } from './orders.js';
import { fulfilmentRouter } from './fulfilment.js';
import { adminRouter } from './admin.js';
import { aiRouter } from './ai.js';
export const extraRouters: Router[] = [cartRouter, ordersRouter, fulfilmentRouter, adminRouter, aiRouter];
