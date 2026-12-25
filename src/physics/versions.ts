export const CURRENT_PHYSICS = 18
export const physicsVersions = [
  2,
  3,
  4,
  5,
  6,
  7,
  8,
  9,
  10,
  11,
  12,
  13,
  14,
  15,
  16,
  17,
  CURRENT_PHYSICS,
] as const
export type PhysicsVersion = (typeof physicsVersions)[number]
