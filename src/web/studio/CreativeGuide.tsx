import { useEffect, useState } from 'react';
import { BookOpenText } from 'lucide-react';
import { Modal } from '../components/Modal.js';
import { api, errorText } from './state.js';
import { Busy, ErrorMessage } from './ui.js';

const topics = [
  { id: 'creative', title: '剧本与分镜' },
  { id: 'video', title: '视频提示' },
  { id: 'assets', title: '素材' },
] as const;
type Topic = (typeof topics)[number]['id'];

export function CreativeGuide({ onClose }: { onClose: () => void }) {
  const [topic, setTopic] = useState<Topic>('creative'),
    [result, setResult] = useState<{ topic: Topic; text: string; error: string }>(),
    [attempt, setAttempt] = useState(0);
  const guide = result?.topic === topic ? result.text : '',
    error = result?.topic === topic ? result.error : '';
  useEffect(() => {
    let current = true;
    setResult(undefined);
    void api.call('guide_read', { topic }).then(
      (result) => {
        if (current) setResult({ topic, text: result.text, error: '' });
      },
      (reason) => {
        if (current) setResult({ topic, text: '', error: errorText(reason) });
      },
    );
    return () => {
      current = false;
    };
  }, [topic, attempt]);
  return (
    <Modal title="创作规范" onClose={onClose} wide>
      <nav className="segmented creative-guide-topics" aria-label="规范主题">
        {topics.map(({ id, title }) => (
          <button
            key={id}
            aria-pressed={topic === id}
            className={topic === id ? 'active' : ''}
            onClick={() => setTopic(id)}
          >
            {title}
          </button>
        ))}
      </nav>
      <ErrorMessage message={error} />
      {error && <button onClick={() => setAttempt((n) => n + 1)}>重新读取</button>}
      {!error && !guide && <Busy />}
      {guide && (
        <article className="creative-guide" aria-label={topics.find((t) => t.id === topic)!.title}>
          {guide.split('\n\n').map((block, index) => {
            const [heading, ...body] = block.split('\n');
            return (
              <section key={`${topic}-${index}`}>
                <h3>
                  {index === 0 && <BookOpenText size={17} aria-hidden="true" />}
                  {heading}
                </h3>
                <p>{body.join('\n')}</p>
              </section>
            );
          })}
        </article>
      )}
    </Modal>
  );
}
