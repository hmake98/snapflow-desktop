import type { DataStores, OnboardingProgress } from "../data/stores";
import { localStores } from "../data/local-stores";

/** Onboarding progress on this computer. Steps: 1 tenant, 3 workspace, 4 connectors. */
export class OnboardingService {
  constructor(
    private readonly stores: () => Pick<DataStores, "onboarding"> = localStores
  ) {}

  private get store() {
    return this.stores().onboarding;
  }

  async getProgress(): Promise<OnboardingProgress | null> {
    return this.store.get();
  }

  async initializeProgress(): Promise<void> {
    if (!this.store.get()) {
      this.store.set({ currentStep: 1, isComplete: false });
    }
  }

  async setStep(step: number): Promise<void> {
    const progress = this.store.get() ?? { currentStep: 1, isComplete: false };
    this.store.set({ ...progress, currentStep: step });
  }

  async complete(): Promise<void> {
    this.store.set({ currentStep: 5, isComplete: true });
  }

  async reset(): Promise<void> {
    this.store.set({ currentStep: 1, isComplete: false });
  }
}

export const onboardingService = new OnboardingService();
