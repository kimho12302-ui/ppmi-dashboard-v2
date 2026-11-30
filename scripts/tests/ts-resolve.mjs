// npm test 가 먼저 불러온다(package.json "test": node --import ./scripts/tests/ts-resolve.mjs --test ...).
// 확장자 없는 상대 import 를 .ts 로 찾게 하는 보조(ts-resolve-hooks.mjs)를 등록한다.
import { register } from "node:module";

register("./ts-resolve-hooks.mjs", import.meta.url);
