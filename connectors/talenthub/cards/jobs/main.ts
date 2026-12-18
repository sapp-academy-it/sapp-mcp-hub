// The job card's entry: connects to the host, then draws each tool result it is sent.
import { App } from '@modelcontextprotocol/ext-apps/app-with-deps';
import { renderLoading, renderResult, type CardMode, type CardResult } from './render';

const OVERDUE_TOOL = 'talenthub_overdue_jobs';
const OVERDUE_DEFAULT_DAYS = 7;

const root = document.getElementById('card');
if (root) {
  const app = new App({ name: 'talenthub-jobs-card', version: '1.0.0' });
  let mode: CardMode = { kind: 'jobs' };
  let last: CardResult | undefined;
  const draw = () => {
    if (last) renderResult(root, last, mode, (url) => void app.openLink({ url }).catch(() => undefined));
  };

  // The arguments tell which tool ran when the host does not say it: only the overdue tool takes withinDays.
  app.ontoolinput = ({ arguments: args }) => {
    const days = args?.withinDays;
    if (typeof days === 'number') mode = { kind: 'overdue', withinDays: days };
    draw();
  };
  app.ontoolresult = (result) => {
    last = result;
    draw();
  };

  renderLoading(root);
  app
    .connect()
    .then(() => {
      const tool = app.getHostContext()?.toolInfo?.tool.name;
      if (tool === OVERDUE_TOOL && mode.kind !== 'overdue') mode = { kind: 'overdue', withinDays: OVERDUE_DEFAULT_DAYS };
      draw();
    })
    .catch(() => {
      root.textContent = 'Không kết nối được với khung chat.';
    });
}
