import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { DEFAULT_FEEDBACK_OPTIONS_BUNDLE } from '../lib/feedbackTaxonomy';
import type { FeedbackOptionsPayload } from '../types/domain';

export function useFeedbackOptions() {
  const [options, setOptions] = useState<FeedbackOptionsPayload>(DEFAULT_FEEDBACK_OPTIONS_BUNDLE);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<FeedbackOptionsPayload>('/feedback-options');
      if (res.data) setOptions(res.data);
    } catch {
      // Keep default official taxonomy fallback
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { options, setOptions, reload, loading };
}
