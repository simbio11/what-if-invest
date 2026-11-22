import React, { useState } from 'react';
import { apiClient, ApiClientError } from '../api/client';

interface UploadModalProps {
  symbol: string;
  onClose: () => void;
  onUploaded: (message: string) => void;
}

export const UploadModal: React.FC<UploadModalProps> = ({ symbol, onClose, onUploaded }) => {
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleClose = () => {
    if (submitting) return;
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.uploadLocalData(symbol, file);
      onUploaded(
        `${res.symbol} 로컬 ${res.granularity === 'hourly' ? '시간봉' : '일봉'} ${res.rows_imported.toLocaleString()}행 반영 (${res.from_date} ~ ${res.to_date})`
      );
      onClose();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : '업로드에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={handleClose}>
      <form className="modal-card" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <h3 style={{ margin: 0, fontSize: 15 }}>로컬 CSV / Parquet 업로드 ({symbol})</h3>
        <p style={{ margin: 0, color: 'var(--text-muted)', lineHeight: 1.55, fontSize: 12.5 }}>
          필수 컬럼: <code>date/datetime</code>, <code>open</code>, <code>high</code>,{' '}
          <code>low</code>, <code>close</code> (선택: <code>volume</code>). 업로드된 구간의 데이터는
          외부 API보다 최우선으로 적용됩니다.
        </p>
        <div className="modal-dropzone">
          <input
            type="file"
            accept=".csv,.parquet"
            disabled={submitting}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </div>
        {error && <div style={{ color: 'var(--down)', fontSize: 12.5 }}>{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={handleClose} disabled={submitting}>
            취소
          </button>
          <button type="submit" className="btn primary" disabled={!file || submitting}>
            {submitting ? '업로드 중...' : '업로드'}
          </button>
        </div>
      </form>
    </div>
  );
};
