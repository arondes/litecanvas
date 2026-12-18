export const GLOBAL_MEMORY_BUDGET_BYTES = 576 * 1024 * 1024;

export interface MemoryBudgetParticipant {
  id: string;
  priority: number; // lower number = evicted first when global budget is exceeded
  getBytes: () => number;
  reclaimToBytes: (targetBytes: number) => number;
}

class MemoryBudgetCoordinator {
  private readonly participants = new Map<string, MemoryBudgetParticipant>();
  private readonly maxBytes: number;

  constructor(maxBytes = GLOBAL_MEMORY_BUDGET_BYTES) {
    this.maxBytes = Math.max(1024 * 1024, Math.floor(maxBytes));
  }

  register(participant: MemoryBudgetParticipant): void {
    this.participants.set(participant.id, participant);
  }

  unregister(id: string): void {
    this.participants.delete(id);
  }

  getTotalBytes(): number {
    let total = 0;
    for (const p of this.participants.values()) {
      const b = p.getBytes();
      if (Number.isFinite(b) && b > 0) total += b;
    }
    return total;
  }

  getBreakdown(): Array<{ id: string; bytes: number }> {
    return Array.from(this.participants.values()).map((p) => ({
      id: p.id,
      bytes: Math.max(0, p.getBytes()),
    }));
  }

  enforce(reserveBytes = 0): number {
    const safeReserve = Number.isFinite(reserveBytes) ? Math.max(0, Math.round(reserveBytes)) : 0;
    const ceiling = Math.max(0, this.maxBytes - safeReserve);
    let total = this.getTotalBytes();
    if (total <= ceiling) return 0;

    let excess = total - ceiling;
    let totalReclaimed = 0;

    const ordered = Array.from(this.participants.values()).sort(
      (a, b) => a.priority - b.priority
    );

    for (const p of ordered) {
      if (excess <= 0) break;
      const curBytes = Math.max(0, p.getBytes());
      if (curBytes === 0) continue;
      const target = Math.max(0, curBytes - excess);
      const before = curBytes;
      p.reclaimToBytes(target);
      const after = Math.max(0, p.getBytes());
      const reclaimed = Math.max(0, before - after);
      excess -= reclaimed;
      totalReclaimed += reclaimed;
      total -= reclaimed;
    }

    return totalReclaimed;
  }
}

export const memoryBudgetCoordinator = new MemoryBudgetCoordinator(
  GLOBAL_MEMORY_BUDGET_BYTES
);
export { MemoryBudgetCoordinator };
