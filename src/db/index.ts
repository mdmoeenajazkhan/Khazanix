import type { KhazanixRepository } from './repository';
import { SqliteKhazanixRepository } from './sqliteRepository';

export const repository: KhazanixRepository = new SqliteKhazanixRepository();
export type { KhazanixRepository } from './repository';
