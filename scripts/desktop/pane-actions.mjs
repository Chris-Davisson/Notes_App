/** A view can move between the header and More as the pane resizes. */
export async function chooseView(scope, name) {
  const button = scope.getByTestId('view-' + name);
  await button.waitFor({ state: 'attached' });
  if (!await button.isVisible()) await scope.getByRole('button', { name: 'More pane actions' }).click();
  await button.click();
}
