import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * 프로젝트 폴더의 .env를 읽어 환경 변수로 넣어요 (npm run setup이 만든 파일).
 * 이미 설정된 환경 변수는 덮어쓰지 않아서, 배포 서비스의 secrets나 앱 설정의 env가 항상 우선이에요.
 * .env가 없으면(예: Docker, Fly) 아무것도 하지 않아요.
 */
export function loadDotEnv(file = fileURLToPath(new URL('../.env', import.meta.url))): boolean {
  if (typeof process.loadEnvFile !== 'function' || !existsSync(file)) return false;
  process.loadEnvFile(file);
  return true;
}
