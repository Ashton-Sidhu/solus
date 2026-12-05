import { getContext, onDestroy, setContext, untrack } from 'svelte';
import { PrReactionWrites } from '@solus/client-core/pr-social';
import { serverConnections } from '@solus/client-core/server-connections';
import type { PrReactionContent, PrReactions } from '@solus/contracts/pr-social';
import type { RepoRef } from '@solus/contracts/providers';
import { getSettingsContext } from '../../../contexts';
import { toasts } from '../../../lib/toasts';

const KEY = Symbol('pr-reactions');

export interface PrReactionsSubject {
  serverId: string;
  repo: RepoRef;
  number: number;
}

export interface ReactionWrites {
  readonly canWrite: boolean;
  shown(targetId: string | null, read: PrReactions | undefined): PrReactions | undefined;
  toggle(targetId: string | null, content: PrReactionContent, read: PrReactions | undefined): void;
}

export class PrPageReactions implements ReactionWrites {
  #version = $state(0);
  #writes: PrReactionWrites | null = null;
  #subjectKey: string | null = null;
  #stop: (() => void) | null = null;

  constructor(private readonly accountKey: () => string) {}

  follow(subject: PrReactionsSubject | null): void {
    const accountKey = this.accountKey();
    const key = subject
      ? JSON.stringify([subject.serverId, subject.repo.host, subject.repo.owner, subject.repo.repo, subject.number, accountKey])
      : null;
    if (key === this.#subjectKey) return;
    untrack(() => {
      this.close();
      if (!subject) return;
      const { serverId, number } = subject;
      const writes = new PrReactionWrites(
        () => {
          if (this.accountKey() !== accountKey)
            throw new Error('The account changed. Refresh this PR.');
          return serverConnections.apiFor(serverId);
        },
        { host: subject.repo.host, owner: subject.repo.owner, repo: subject.repo.repo },
        number,
      );
      const stop = writes.subscribe(() => this.#version++);
      this.#writes = writes;
      this.#subjectKey = key;
      this.#stop = () => {
        stop();
        writes.dispose();
      };
      this.#version++;
    });
  }

  close(): void {
    this.#stop?.();
    this.#stop = null;
    this.#writes = null;
    this.#subjectKey = null;
  }

  shown(targetId: string | null, read: PrReactions | undefined): PrReactions | undefined {
    void this.#version;
    return this.#writes?.shown(targetId, read) ?? read;
  }

  get canWrite(): boolean {
    void this.#version;
    return this.#writes !== null;
  }

  toggle(targetId: string | null, content: PrReactionContent, read: PrReactions | undefined): void {
    void this.#writes?.toggle(targetId, content, read).catch((error) =>
      toasts.error('Could not change the reaction', {
        description: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

export function providePrReactions(): PrPageReactions {
  const settings = getSettingsContext();
  const reactions = new PrPageReactions(() => settings.personal.accountKey);
  provideReactionWrites(reactions);
  onDestroy(() => reactions.close());
  return reactions;
}

export function provideReactionWrites(writes: ReactionWrites): void {
  setContext(KEY, writes);
}

export function getPrReactions(): ReactionWrites | undefined {
  return getContext<ReactionWrites | undefined>(KEY);
}
