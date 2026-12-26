import type { AdHocStepInput, ClientDTO, Run, StepType } from '@oidc-playground/shared';
import { useState } from 'react';
import { AddStepDropdown } from '../experiments/AddStepDropdown.js';
import { RunStepDialog, type RunStepDraftValues } from './RunStepDialog.js';
import { buildAdHocStepInput, createDefaultAdHocDraft, getRunPriorSteps } from './run-utils.js';

export interface AdHocStepComposerProps {
  run: Run;
  client: ClientDTO;
  disabled?: boolean;
  onAppendStep: (step: AdHocStepInput) => Promise<void>;
}

export function AdHocStepComposer({
  run,
  client,
  disabled = false,
  onAppendStep,
}: AdHocStepComposerProps) {
  const [selectedType, setSelectedType] = useState<StepType | null>(null);
  const [initialDraft, setInitialDraft] = useState<RunStepDraftValues | null>(null);

  const priorSteps = getRunPriorSteps(run.steps);

  const handleSelectType = (nextType: StepType) => {
    const draft = createDefaultAdHocDraft(nextType, client.defaultScopes);
    setSelectedType(nextType);
    setInitialDraft({
      name: draft.name,
      enabled: draft.enabled,
      continueOnError: draft.continueOnError,
      config: draft.config,
    });
  };

  const handleClose = () => {
    setSelectedType(null);
    setInitialDraft(null);
  };

  const handleSubmit = async (values: RunStepDraftValues) => {
    if (!selectedType) {
      return;
    }
    const stepInput = buildAdHocStepInput({
      type: selectedType,
      name: values.name,
      enabled: values.enabled,
      continueOnError: values.continueOnError,
      config: values.config,
    });
    await onAppendStep(stepInput);
    handleClose();
  };

  return (
    <>
      <AddStepDropdown
        disabled={disabled}
        align="left"
        openDirection="up"
        fullWidth
        label="Add Ad-Hoc Step"
        menuHeading="Add Ad-Hoc Step"
        onAddStep={handleSelectType}
      />

      <RunStepDialog
        open={selectedType !== null && initialDraft !== null}
        mode="create"
        runId={run.id}
        type={selectedType}
        initialDraft={initialDraft}
        client={client}
        priorSteps={priorSteps}
        onSubmit={handleSubmit}
        onCancel={handleClose}
      />
    </>
  );
}
