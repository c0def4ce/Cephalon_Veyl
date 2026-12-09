export function subcommandOf(interaction) {
  const first = interaction.data?.options?.[0];
  return first?.type === 1 ? first.name : null;
}

export function argsOf(interaction) {
  const first = interaction.data?.options?.[0];
  const options = first?.type === 1 ? first.options ?? [] : interaction.data?.options ?? [];
  return Object.fromEntries(options.map(option => [option.name, option.value]));
}

export function focusedOf(interaction) {
  const first = interaction.data?.options?.[0];
  const options = first?.type === 1 ? first.options ?? [] : interaction.data?.options ?? [];
  const focused = options.find(option => option.focused);
  return focused ? { name: focused.name, value: String(focused.value ?? "") } : null;
}
