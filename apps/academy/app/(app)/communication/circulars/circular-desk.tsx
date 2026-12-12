'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import React, { useState } from 'react';
import {
  createCircularAction,
  publishCircularAction,
  unpublishCircularAction,
  fetchCircularStatsAction,
  exportUnreadSegmentAction,
  uploadCircularFile,
  CircularAttachmentInput,
} from './actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Field, FieldErrorsScope, useFieldErrors } from '@/components/ui/field-errors';
import { formatDatePk, formatTimePk } from '@/lib/dates';
import { toast } from 'sonner';
import { discardUnusedUpload } from '@/lib/uploads/discard';

interface MessageSegment {
  id: string;
  name: string;
  segment_type: string;
}

interface CircularItem {
  id: string;
  title: string;
  body_en: string | null;
  body_ur: string | null;
  publish_at: string;
  expires_at: string | null;
  status: 'draft' | 'published' | 'unpublished' | 'archived';
  created_at: string;
  stats?: {
    total_targeted_guardians: number;
    read_guardians_count: number;
    unread_guardians_count: number;
    read_percentage: number;
    formatted_stats: string;
  } | null;
  circular_attachment: {
    id: string;
    file_name: string;
    mime_type: string;
    size_bytes: number;
    storage_path: string;
  }[];
  circular_audience: {
    id: string;
    segment_id: string;
    message_segment: {
      id: string;
      name: string;
      segment_type: string;
    };
  }[];
}

interface CircularDeskProps {
  circulars: CircularItem[];
  segments: MessageSegment[];
  campuses: { id: string; name: string }[];
}

const MAX_ATTACHMENT_SIZE_BYTES = 10 * 1024 * 1024; // 10MB
const MAX_ATTACHMENTS = 5;

export function CircularDesk({ circulars, segments, campuses }: CircularDeskProps) {
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isComposeOpen, setIsComposeOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  // Each problem goes under its own field (audit UX-08); the database's refusals stay at the top of the form.
  const fields = useFieldErrors();

  // Form State
  const [title, setTitle] = useState('');
  const [bodyEn, setBodyEn] = useState('');
  const [bodyUr, setBodyUr] = useState('');
  const [campusId, setCampusId] = useState('');
  const [publishAtOption, setPublishAtOption] = useState<'now' | 'schedule'>('now');
  const [scheduleDateTime, setScheduleDateTime] = useState('');
  const [expiresDateTime, setExpiresDateTime] = useState('');
  const [selectedSegmentIds, setSelectedSegmentIds] = useState<string[]>([]);
  const [attachments, setAttachments] = useState<CircularAttachmentInput[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  // Stats Modal State (FR-M13)
  const [selectedStatsCircular, setSelectedStatsCircular] = useState<CircularItem | null>(null);
  const [statsData, setStatsData] = useState<{ stats: any; unreadGuardians: any[] } | null>(null);
  const [isLoadingStats, setIsLoadingStats] = useState(false);
  const [exportSegmentName, setExportSegmentName] = useState('');
  const [isExporting, setIsExporting] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const handleOpenStats = async (circ: CircularItem) => {
    setSelectedStatsCircular(circ);
    setIsLoadingStats(true);
    setStatsData(null);
    setExportFeedback(null);
    setExportSegmentName(`Unread: ${circ.title}`);
    try {
      const data = await fetchCircularStatsAction(circ.id);
      setStatsData(data);
    } catch (e: any) {
      setExportFeedback({ type: 'error', message: e.message || 'Failed to load read stats.' });
    } finally {
      setIsLoadingStats(false);
    }
  };

  const handleExportUnread = async () => {
    if (!selectedStatsCircular) return;
    setIsExporting(true);
    setExportFeedback(null);
    try {
      const res = await exportUnreadSegmentAction(selectedStatsCircular.id, exportSegmentName);
      if (res.success) {
        setExportFeedback({
          type: 'success',
          message: `Unread follow-up segment "${exportSegmentName}" created successfully! You can now use it in SMS/Campaign dispatch.`,
        });
      } else {
        setExportFeedback({ type: 'error', message: res.error || 'Failed to export segment.' });
      }
    } catch (e: any) {
      setExportFeedback({ type: 'error', message: e.message || 'Export error.' });
    } finally {
      setIsExporting(false);
    }
  };

  const filteredCirculars = circulars.filter((c) => {
    const matchesStatus = filterStatus === 'all' || c.status === filterStatus;
    const matchesSearch =
      searchQuery === '' ||
      c.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (c.body_en && c.body_en.toLowerCase().includes(searchQuery.toLowerCase()));
    return matchesStatus && matchesSearch;
  });

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setAttachmentError(null);
    const files = e.target.files;
    if (!files || files.length === 0) return;

    if (attachments.length + files.length > MAX_ATTACHMENTS) {
      setAttachmentError(`Maximum ${MAX_ATTACHMENTS} attachments allowed per circular.`);
      return;
    }

    const newAttachments: CircularAttachmentInput[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!file) continue;

      // AC 1: Validate file size (<= 10MB)
      if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
        setAttachmentError(
          `Attachment "${file.name}" (${(file.size / 1024 / 1024).toFixed(2)} MB) exceeds the 10 MB maximum limit.`
        );
        // Keep the files that did upload before this one, so they are not left behind unseen.
        setAttachments([...attachments, ...newAttachments]);
        return;
      }

      const fd = new FormData();
      fd.set('file', file);
      const uploaded = await uploadCircularFile(fd);
      if (uploaded.error || !uploaded.storagePath) {
        setAttachmentError(uploaded.error ?? 'Could not upload the file.');
        setAttachments([...attachments, ...newAttachments]);
        return;
      }
      newAttachments.push({
        file_name: file.name,
        mime_type: file.type || 'application/octet-stream',
        size_bytes: file.size,
        storage_path: uploaded.storagePath,
      });
    }

    setAttachments([...attachments, ...newAttachments]);
  };

  const removeAttachment = (index: number) => {
    // A file taken off before the circular is saved is handed back so it is deleted. For a file
    // that a saved circular already uses, the database does nothing.
    const removed = attachments[index];
    if (removed) void discardUnusedUpload('circulars', removed.storage_path);
    setAttachments(attachments.filter((_, idx) => idx !== index));
  };

  const handleSaveCircular = async (status: 'draft' | 'published') => {
    setErrorMessage(null);
    setSuccessMessage(null);
    setAttachmentError(null);

    if (!title.trim()) {
      setErrorMessage(fields.take({ error: 'Please enter a circular title.', fieldErrors: { title: 'Please enter a circular title.' } }));
      return;
    }

    if (!bodyEn.trim() && !bodyUr.trim()) {
      setErrorMessage(fields.take({ error: 'Please enter circular body content in English or Urdu.', fieldErrors: { body_en: 'Please enter circular body content in English or Urdu.' } }));
      return;
    }

    let publishAt = new Date().toISOString();
    if (publishAtOption === 'schedule') {
      if (!scheduleDateTime) {
        setErrorMessage(fields.take({ error: 'Please select a scheduled publish date and time.', fieldErrors: { publish_at: 'Please select a scheduled publish date and time.' } }));
        return;
      }
      publishAt = new Date(scheduleDateTime).toISOString();
    }

    let expiresAt: string | undefined = undefined;
    if (expiresDateTime) {
      expiresAt = new Date(expiresDateTime).toISOString();
    }

    setIsSubmitting(true);
    try {
      const res = await createCircularAction({
        title,
        body_en: bodyEn,
        body_ur: bodyUr,
        campus_id: campusId || undefined,
        publish_at: publishAt,
        expires_at: expiresAt,
        status,
        segment_ids: selectedSegmentIds,
        attachments,
      });

      if (!res.success) {
        setErrorMessage(fields.take({ ...res, error: res.error || 'Failed to save circular.' }));
      } else {
        setSuccessMessage(`Circular "${title}" successfully ${status === 'published' ? 'published' : 'saved as draft'}.`);
        setIsComposeOpen(false);
        // Reset form
        fields.reset();
        setTitle('');
        setBodyEn('');
        setBodyUr('');
        setCampusId('');
        setSelectedSegmentIds([]);
        setAttachments([]);
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'An unexpected error occurred.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTogglePublish = async (circular: CircularItem) => {
    if (circular.status === 'published') {
      const res = await unpublishCircularAction(circular.id);
      if (!res.success) {
        toast.error(res.error || 'The circular could not be taken down.');
      }
    } else {
      const res = await publishCircularAction(circular.id);
      if (!res.success) {
        toast.error(res.error || 'The circular could not be published.');
      }
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Circular Publishing Desk</h1>
          <p className="text-sm text-muted-foreground">
            Publish school circulars with bilingual text (English & Urdu), target specific segments, and attach up to 5 files (max 10MB each).
          </p>
        </div>
        <Button
          id="compose-circular-btn"
          onClick={() => setIsComposeOpen(true)}
          className="bg-primary text-primary-foreground hover:bg-primary/90"
        >
          Compose Circular
        </Button>
      </div>

      {successMessage && (
        <div className="p-4 rounded-md bg-success/10 border border-success/20 text-success text-sm">
          {successMessage}
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row gap-4 items-center justify-between">
        <div className="flex flex-wrap gap-2 items-center">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Status:</span>
          {['all', 'published', 'draft', 'unpublished', 'archived'].map((status) => (
            <button
              key={status}
              onClick={() => setFilterStatus(status)}
              className={`px-3 py-1 text-xs font-medium rounded-full capitalize transition-colors ${
                filterStatus === status
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:bg-muted/80'
              }`}
            >
              {status}
            </button>
          ))}
        </div>
        <div className="w-full sm:w-64">
          <Input aria-label="Search circulars"
            placeholder="Search circulars..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="text-sm"
          />
        </div>
      </div>

      {/* Circulars List */}
      <div className="rounded-lg border bg-card text-card-foreground shadow-sm overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Title & Preview</TableHead>
              <TableHead>Target Audience</TableHead>
              <TableHead>Publish Date</TableHead>
              <TableHead>Attachments</TableHead>
              <TableHead>Read Stats</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredCirculars.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                  No circulars found matching the filter criteria.
                </TableCell>
              </TableRow>
            ) : (
              filteredCirculars.map((circ) => {
                const isFuture = new Date(circ.publish_at) > new Date();
                return (
                  <TableRow key={circ.id}>
                    <TableCell className="max-w-xs">
                      <div className="font-semibold text-foreground truncate">{circ.title}</div>
                      {circ.body_en && (
                        <div className="text-xs text-muted-foreground line-clamp-1">{circ.body_en}</div>
                      )}
                      {circ.body_ur && (
                        <div className="text-xs text-muted-foreground line-clamp-1 font-arabic" dir="rtl">
                          {circ.body_ur}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {circ.circular_audience.length === 0 ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-info-muted text-info">
                          All Campus Students
                        </span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {circ.circular_audience.map((aud) => (
                            <span
                              key={aud.id}
                              className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-primary-muted text-primary"
                            >
                              {aud.message_segment?.name || 'Segment'}
                            </span>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div>{formatDatePk(circ.publish_at)}</div>
                      <div className="text-xs text-muted-foreground">
                        {formatTimePk(circ.publish_at)}
                        {isFuture && <span className="ml-1 text-warning font-semibold">(Scheduled)</span>}
                      </div>
                    </TableCell>
                    <TableCell>
                      {circ.circular_attachment.length > 0 ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-secondary text-secondary-foreground">
                          📎 {circ.circular_attachment.length} files
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">None</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {circ.stats ? (
                        <div className="space-y-1">
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-primary/10 text-primary">
                            {circ.stats.formatted_stats}
                          </span>
                          <div className="w-24 bg-muted rounded-full h-1.5 overflow-hidden">
                            <div
                              className="bg-primary h-1.5 rounded-full"
                              style={{ width: `${Math.min(circ.stats.read_percentage || 0, 100)}%` }}
                            />
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold uppercase tracking-wider ${
                          circ.status === 'published'
                            ? 'bg-success-muted text-success'
                            : circ.status === 'draft'
                            ? 'bg-warning-muted text-foreground'
                            : circ.status === 'unpublished'
                            ? 'bg-warning-muted text-foreground'
                            : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {circ.status}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          id={`btn-view-stats-${circ.id}`}
                          variant="outline"
                          size="sm"
                          onClick={() => handleOpenStats(circ)}
                          className="text-xs"
                        >
                          View Stats
                        </Button>
                        {circ.status === 'published' ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleTogglePublish(circ)}
                            className="text-xs text-warning hover:text-warning"
                          >
                            Unpublish
                          </Button>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleTogglePublish(circ)}
                            className="text-xs text-success hover:text-success"
                          >
                            Publish Now
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {/* Compose Circular Modal */}
      {isComposeOpen && (
        <div className="app-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-lg bg-card p-6 shadow-xl border">
            <h2 className="text-xl font-bold text-foreground mb-4">Compose New Circular</h2>

            {errorMessage && (
              <div className="p-3 mb-4 rounded bg-destructive/10 border border-destructive/20 text-destructive text-sm">
                {errorMessage}
              </div>
            )}

            <FieldErrorsScope fields={fields}>
              <div className="space-y-4">
                <div>
                  <Label htmlFor="circular-title">Title *</Label>
                  <Input
                    id="circular-title"
                    name="title"
                    placeholder="e.g. Science Fair 2026 Guidelines"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <Label htmlFor="circular-campus">Campus (Optional)</Label>
                    <Field>
                      <select
                        id="circular-campus"
                        name="campus_id"
                        value={campusId}
                        onChange={(e) => setCampusId(e.target.value)}
                        className="w-full mt-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
                      >
                        <option value="">All Campuses (Tenant-wide)</option>
                        {campuses.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>

                  <div>
                    <Label htmlFor="circular-segments">Target Audience Segments</Label>
                    <Field>
                      <select
                        id="circular-segments"
                        name="segment_ids"
                        multiple
                        value={selectedSegmentIds}
                        onChange={(e) => {
                          const options = Array.from(e.target.selectedOptions, (option) => option.value);
                          setSelectedSegmentIds(options);
                        }}
                        className="w-full mt-1 rounded-md border border-input bg-background px-3 py-1.5 text-sm h-24"
                      >
                        {segments.map((seg) => (
                          <option key={seg.id} value={seg.id}>
                            {seg.name} ({seg.segment_type})
                          </option>
                        ))}
                      </select>
                    </Field>
                    <span className="text-xs text-muted-foreground">Hold Ctrl/Cmd to select multiple segments.</span>
                  </div>
                </div>

                <div>
                  <Label htmlFor="body-en">English Body Content</Label>
                  <Field>
                    <textarea
                      id="body-en"
                      name="body_en"
                      rows={3}
                      placeholder="Dear Parents, please be informed that..."
                      value={bodyEn}
                      onChange={(e) => setBodyEn(e.target.value)}
                      className="w-full mt-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                  </Field>
                </div>

                <div>
                  <Label htmlFor="body-ur">Urdu Body Content (اردو مواد)</Label>
                  <Field>
                    <textarea
                      id="body-ur"
                      name="body_ur"
                      rows={3}
                      dir="rtl"
                      placeholder="محترم والدین، مطلع کیا جاتا ہے کہ..."
                      value={bodyUr}
                      onChange={(e) => setBodyUr(e.target.value)}
                      className="w-full mt-1 rounded-md border border-input bg-background px-3 py-2 text-sm font-arabic"
                    />
                  </Field>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <Label>Publish Schedule</Label>
                    <div className="mt-1 flex gap-4">
                      <label className="flex items-center gap-1.5 text-sm">
                        <input
                          type="radio"
                          name="publishOption"
                          checked={publishAtOption === 'now'}
                          onChange={() => setPublishAtOption('now')}
                        />
                        Immediately
                      </label>
                      <label className="flex items-center gap-1.5 text-sm">
                        <input
                          type="radio"
                          name="publishOption"
                          checked={publishAtOption === 'schedule'}
                          onChange={() => setPublishAtOption('schedule')}
                        />
                        Schedule for Future
                      </label>
                    </div>
                    {publishAtOption === 'schedule' && (
                      <Input aria-label="Publish date and time"
                        name="publish_at"
                        type="datetime-local"
                        value={scheduleDateTime}
                        onChange={(e) => setScheduleDateTime(e.target.value)}
                        className="mt-2 text-sm"
                      />
                    )}
                  </div>

                  <div>
                    <Label htmlFor="expires-at">Expiry Date & Time (Optional)</Label>
                    <Input
                      id="expires-at"
                      name="expires_at"
                      type="datetime-local"
                      value={expiresDateTime}
                      onChange={(e) => setExpiresDateTime(e.target.value)}
                      className="mt-1 text-sm"
                    />
                  </div>
                </div>

                {/* Attachments Section */}
                <div className="border-t pt-4">
                  <Label>Attachments (Max 5 files, 10MB per file)</Label>
                  <Input aria-label="Attachments (Max 5 files, 10MB per file)"
                    id="circular-attachment-input"
                    type="file"
                    multiple
                    onChange={handleFileUpload}
                    disabled={attachments.length >= MAX_ATTACHMENTS}
                    className="mt-1 text-sm"
                  />

                  {attachmentError && (
                    <p id="attachment-size-error" className="mt-1 text-xs text-destructive font-medium">
                      {attachmentError}
                    </p>
                  )}

                  {attachments.length > 0 && (
                    <div className="mt-3 space-y-1.5">
                      {attachments.map((att, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between p-2 rounded bg-muted/40 border text-xs"
                        >
                          <span className="font-medium truncate max-w-md">
                            📎 {att.file_name} ({(att.size_bytes / 1024 / 1024).toFixed(2)} MB)
                          </span>
                          <button
                            type="button"
                            onClick={() => removeAttachment(idx)}
                            className="text-destructive hover:underline text-xs"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </FieldErrorsScope>

            <div className="mt-6 flex justify-end gap-3 border-t pt-4">
              <Button
                variant="outline"
                onClick={() => setIsComposeOpen(false)}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              <Button
                variant="secondary"
                onClick={() => handleSaveCircular('draft')}
                disabled={isSubmitting}
              >
                Save Draft
              </Button>
              <Button
                id="submit-circular-btn"
                onClick={() => handleSaveCircular('published')}
                disabled={isSubmitting}
              >
                {isSubmitting ? 'Saving...' : 'Publish Circular'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Read Receipts & Stats Modal (FR-M13) */}
      {selectedStatsCircular && (
        <div id="circular-stats-modal" className="app-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-lg bg-card p-6 shadow-xl border">
            <div className="flex items-center justify-between pb-3 border-b mb-4">
              <h2 className="text-xl font-bold text-foreground">
                Read Receipts & Stats
              </h2>
              <button
                onClick={() => setSelectedStatsCircular(null)}
                className="text-muted-foreground hover:text-foreground text-sm font-semibold p-1"
              >
                ✕
              </button>
            </div>

            <p className="text-sm font-medium text-foreground mb-4">
              Circular: <span className="font-bold">{selectedStatsCircular.title}</span>
            </p>

            {isLoadingStats ? (
              <div className="py-8 text-center text-sm text-muted-foreground">Loading read stats...</div>
            ) : statsData ? (
              <div className="space-y-6">
                {/* Stats Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                  <div className="p-3 bg-muted/40 rounded-lg border">
                    <div className="text-xs text-muted-foreground font-medium">Targeted Guardians</div>
                    <div id="stat-total-targeted" className="text-lg font-bold text-foreground mt-1">
                      {statsData.stats?.total_targeted_guardians ?? 0}
                    </div>
                  </div>
                  <div className="p-3 bg-success-muted rounded-lg border border-success/30">
                    <div className="text-xs text-success font-medium">Read Receipts</div>
                    <div id="stat-read-count" className="text-lg font-bold text-success mt-1">
                      {statsData.stats?.read_guardians_count ?? 0}
                    </div>
                  </div>
                  <div className="p-3 bg-warning-muted rounded-lg border border-warning/30">
                    <div className="text-xs text-warning font-medium">Unread</div>
                    <div id="stat-unread-count" className="text-lg font-bold text-warning mt-1">
                      {statsData.stats?.unread_guardians_count ?? 0}
                    </div>
                  </div>
                  <div className="p-3 bg-primary/10 rounded-lg border border-primary/20">
                    <div className="text-xs text-primary font-medium">Open Rate</div>
                    <div id="stat-open-rate" className="text-lg font-bold text-primary mt-1">
                      {statsData.stats?.read_percentage ?? 0}%
                    </div>
                  </div>
                </div>

                <div id="stat-formatted-summary" className="p-3 bg-muted/30 rounded text-sm text-center font-medium">
                  {statsData.stats?.formatted_stats ?? '0 of 0 read (0%)'}
                </div>

                {/* Export Unread Follow-up Section (AC 2) */}
                <div className="p-4 rounded-lg border bg-muted/20 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-foreground">Follow-up with Unread Guardians</h4>
                      <p className="text-xs text-muted-foreground">
                        Export unread guardians into an audience segment for targeted SMS or campaign dispatch.
                      </p>
                    </div>
                  </div>

                  {exportFeedback && (
                    <div
                      id="export-feedback-message"
                      className={`p-2.5 rounded text-xs ${
                        exportFeedback.type === 'success'
                          ? 'bg-success-muted text-success border border-success/30'
                          : 'bg-destructive/10 text-destructive border border-destructive/20'
                      }`}
                    >
                      {exportFeedback.message}
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-2">
                    <Input aria-label="Segment name"
                      id="export-segment-name-input"
                      placeholder="Segment Name (e.g. Sports Day Unread Follow-up)"
                      value={exportSegmentName}
                      onChange={(e) => setExportSegmentName(e.target.value)}
                      className="text-xs"
                    />
                    <Button
                      id="btn-confirm-export-unread"
                      size="sm"
                      onClick={handleExportUnread}
                      disabled={isExporting || (statsData.stats?.unread_guardians_count ?? 0) === 0}
                      className="whitespace-nowrap text-xs"
                    >
                      {isExporting ? 'Exporting...' : 'Export Unread Segment'}
                    </Button>
                  </div>
                </div>

                {/* Unread Guardians List */}
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                    Unread Guardians List ({statsData.unreadGuardians.length})
                  </h4>
                  {statsData.unreadGuardians.length === 0 ? (
                    <div className="p-4 text-center text-xs text-muted-foreground border rounded bg-card">
                      All targeted guardians have opened this circular!
                    </div>
                  ) : (
                    <div id="unread-guardians-list" className="max-h-48 overflow-y-auto border rounded divide-y divide-border text-xs bg-card">
                      {statsData.unreadGuardians.map((ug) => (
                        <div key={ug.guardian_id} className="p-2.5 flex items-center justify-between">
                          <div>
                            <span className="font-semibold text-foreground">{ug.guardian_name}</span>
                          </div>
                          <span className="text-muted-foreground font-mono">{ug.phone_e164 || ug.alt_phone || 'No Phone'}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : null}

            <div className="mt-6 flex justify-end">
              <Button variant="outline" size="sm" onClick={() => setSelectedStatsCircular(null)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
