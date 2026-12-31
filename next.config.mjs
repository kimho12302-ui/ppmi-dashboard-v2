/** @type {import('next').NextConfig} */
const nextConfig = {
  async redirects() {
    return [
      // 밸런스랩 제품별 손익은 월별 요약 안의 보기로 옮겼다 (2026-10-28). 옛 주소·북마크를 살린다.
      // 쿼리(예: ?product=food)는 Next 가 그대로 붙여 넘긴다
      { source: "/brand/balancelab/pnl", destination: "/monthly?view=pnl", permanent: false },
    ];
  },
};

export default nextConfig;
