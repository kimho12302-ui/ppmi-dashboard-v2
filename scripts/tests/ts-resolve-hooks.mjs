// node 시험용 모듈 찾기 보조 (2026-12-01, 중복 제거).
// src/lib 의 순수 모듈이 공용 도우미(예: ./date)를 확장자 없이 import 해도 node 시험에서 찾게 한다.
// Next(웹팩)는 확장자 없는 경로를 원래 찾으므로 빌드에는 영향이 없다. 상대 경로(./ ../)에서만, 못 찾았을 때 .ts 를 붙여 다시 본다.
export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (e) {
    const relative = specifier.startsWith("./") || specifier.startsWith("../");
    const hasExt = /\.[cm]?[jt]sx?$|\.json$/.test(specifier);
    if (e?.code === "ERR_MODULE_NOT_FOUND" && relative && !hasExt) return nextResolve(`${specifier}.ts`, context);
    // 2026-12-01: 「next/server」 처럼 패키지 하위 경로를 확장자 없이 쓰면 node 가 못 찾는다(웹팩은 찾는다). .js 를 붙여 다시 본다
    if (e?.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith("next/") && !hasExt) return nextResolve(`${specifier}.js`, context);
    throw e;
  }
}
