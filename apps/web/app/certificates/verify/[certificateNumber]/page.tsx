'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { certificateRequest } from '@/lib/certificate-api';

type VerifiedCertificate = {
  certificateNumber: string;
  issuedAt: string;
  valid: boolean;
  revokedAt: string | null;
  snapshot: {
    learnerName?: string;
    courseTitle?: string;
    courseSlug?: string;
    courseVersion?: number;
    completedAt?: string;
  };
};

export default function CertificateVerificationPage() {
  const params = useParams<{ certificateNumber: string }>();
  const certificateNumber = params.certificateNumber;
  const [certificate, setCertificate] = useState<VerifiedCertificate | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    certificateRequest<VerifiedCertificate>('verify/' + encodeURIComponent(certificateNumber))
      .then((result) => { if (active) setCertificate(result); })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : 'Certificate could not be verified.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [certificateNumber]);

  return (
    <main className="catalog-shell certificate-verification-shell">
      <header className="workspace-header">
        <Link className="brand" href="/"><span className="brand-mark">E</span><span>EduSphere</span></Link>
        <Link className="quiet-link" href="/catalog">Browse courses</Link>
      </header>
      <section className="certificate-verification-card">
        <p className="eyebrow">EduSphere · Credential verification</p>
        {loading ? <h1>Checking certificate…</h1> : error ? (
          <>
            <h1>Certificate not found.</h1>
            <p className="studio-message studio-error" role="alert">{error}</p>
          </>
        ) : certificate ? (
          <>
            <span className={'certificate-validity ' + (certificate.valid ? 'is-valid' : 'is-revoked')}>
              {certificate.valid ? 'Valid certificate' : 'Revoked certificate'}
            </span>
            <h1>{certificate.snapshot.courseTitle || 'Course completion'}</h1>
            <p className="certificate-recipient">{certificate.snapshot.learnerName || 'Learner'}</p>
            <div className="certificate-details">
              <div><span>Certificate number</span><strong>{certificate.certificateNumber}</strong></div>
              <div><span>Course version</span><strong>{certificate.snapshot.courseVersion ?? '—'}</strong></div>
              <div><span>Issued on</span><strong>{new Date(certificate.issuedAt).toLocaleDateString()}</strong></div>
              {certificate.snapshot.completedAt && <div><span>Completed on</span><strong>{new Date(certificate.snapshot.completedAt).toLocaleDateString()}</strong></div>}
            </div>
            {certificate.revokedAt && <p className="studio-message studio-error">This certificate was revoked on {new Date(certificate.revokedAt).toLocaleDateString()} because a completion requirement was no longer satisfied.</p>}
            <p className="certificate-verification-note">This record is checked against EduSphere's certificate register.</p>
          </>
        ) : null}
      </section>
    </main>
  );
}
