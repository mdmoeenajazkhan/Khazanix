import type { KhazanixRepository } from './repository';
import { WebKhazanixRepository } from './webRepository';

export const repository: KhazanixRepository = new WebKhazanixRepository();
export type { KhazanixRepository } from './repository';
