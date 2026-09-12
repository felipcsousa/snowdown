import type { BoardState } from './BoardState';
import type { Vec3 } from './Vec3';

export interface PlayerState {
  position: Vec3;
  velocity: Vec3;
  /** Facing direction around the Y axis, radians. */
  yaw: number;
  grounded: boolean;
  board: BoardState;
}
