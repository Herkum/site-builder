// "3 games", "1 game".
export const some = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
