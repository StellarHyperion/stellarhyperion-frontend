export function WalletIdenticon({ account }: { account: string }) {
  let seed = 2166136261;
  for (const character of account) seed = Math.imul(seed ^ character.charCodeAt(0), 16777619);
  const hue = (seed >>> 0) % 360;
  const cells = [];
  for (let index = 0; index < 15; index++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    if ((seed & 3) === 0) continue;
    const column = index % 3;
    const row = Math.floor(index / 3);
    cells.push(
      <path
        key={index}
        d={`M${column + 1} ${row + 1}h1v1h-1z${column < 2 ? `M${5 - column} ${row + 1}h1v1h-1z` : ""}`}
      />,
    );
  }
  return (
    <svg viewBox="0 0 7 7" width="30" height="30" aria-hidden="true" data-wallet-avatar>
      <circle cx="3.5" cy="3.5" r="3.5" fill={`hsl(${hue} 67% 82%)`} />
      <g fill={`hsl(${(hue + 26) % 360} 58% 30%)`}>{cells}</g>
    </svg>
  );
}
