// The file is optional and its contents are validated by parseEvaluation in ./evaluation.
const modules = import.meta.glob<unknown>('../synth/evaluation-results.json', {
  eager: true,
  import: 'default',
})

export const loadEvaluationRaw = (): unknown => Object.values(modules)[0]
