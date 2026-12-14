import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import ClassicNavbar from '../../components/navigation/ClassicNavbar';
import api from '../../services/api';
import {
  DEFAULT_COMPANY_DETAILS,
  setCachedCompanyDetails,
} from '../../utils/companyDetails';
import './CompanyDetails.css';

function CompanyDetails() {
  const navigate = useNavigate();

  const [savedSnapshot, setSavedSnapshot] = useState(null);
  const [formData, setFormData] = useState({ ...DEFAULT_COMPANY_DETAILS });
  const [isEditing, setIsEditing] = useState(false);
  const [isConfigured, setIsConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notification, setNotification] = useState(null);

  useEffect(() => {
    loadDetails();
  }, []);

  const loadDetails = async () => {
    setLoading(true);
    try {
      const res = await api.get('/company-details');
      if (res.data?.success && res.data?.data) {
        const d = res.data.data;
        setFormData(d);
        setSavedSnapshot(d);
        setIsConfigured(Boolean(d.isConfigured));
        setCachedCompanyDetails(d);
      }
    } catch (err) {
      setNotification({
        type: 'error',
        message: err.response?.data?.message || 'Failed to load company details',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleEdit = () => {
    setIsEditing(true);
    setNotification(null);
  };

  const handleCancel = () => {
    if (savedSnapshot) {
      setFormData(savedSnapshot);
    }
    setIsEditing(false);
    setNotification(null);
  };

  const handleClear = () => {
    if (isConfigured) return;
    setFormData({
      companyName: '',
      addressLine1: '',
      addressLine2: '',
      city: '',
      telephone1: '',
      telephone2: '',
      mobileNumber: '',
      email: '',
      website: '',
      businessRegNo: '',
      companyDescription: '',
      billFooter1: '',
      billFooter2: '',
      billFooter3: '',
    });
  };

  const handleSaveOrUpdate = async () => {
    if (!String(formData.companyName || '').trim()) {
      setNotification({ type: 'error', message: 'Company Name is required.' });
      return;
    }

    setSaving(true);
    setNotification(null);
    try {
      const res = isConfigured
        ? await api.put('/company-details', formData)
        : await api.post('/company-details', formData);

      if (res.data?.success && res.data?.data) {
        const saved = res.data.data;
        setFormData(saved);
        setSavedSnapshot(saved);
        setIsConfigured(true);
        setIsEditing(false);
        setCachedCompanyDetails(saved);
        setNotification({
          type: 'success',
          message: res.data.message || 'Company Details saved successfully.',
        });
      }
    } catch (err) {
      setNotification({
        type: 'error',
        message: err.response?.data?.message || 'Failed to save Company Details.',
      });
    } finally {
      setSaving(false);
    }
  };

  const fieldsDisabled = loading || !isEditing;

  return (
    <div className="cd-window-wrapper">
      <div className="cd-titlebar">
        <span className="cd-titlebar-text">SOFAST POS — Administration: Company Details</span>
        <button
          type="button"
          className="cd-titlebar-close"
          onClick={() => navigate('/management')}
          title="Close"
        >
          &#x2715;
        </button>
      </div>

      <ClassicNavbar activeMenu="administration" />

      <div className="cd-main">
        {notification && (
          <div className={`cd-notification ${notification.type}`}>
            <span>{notification.message}</span>
            <button
              type="button"
              onClick={() => setNotification(null)}
              style={{ background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700 }}
            >
              ✕
            </button>
          </div>
        )}

        <div className="cd-card">
          <div className="cd-card-title">
            <span>Company Information &amp; Printed Bill Header / Footer Details</span>
            <span style={{ fontSize: '11px', fontWeight: 400 }}>
              {isEditing ? 'Editing Mode — Click Save or Update to apply to future bills' : 'Read-Only Mode — Click Edit to modify'}
            </span>
          </div>

          <div className="cd-card-body">
            <div className="cd-two-col">
              <div className="cd-field">
                <label htmlFor="cd-name">Company Name *</label>
                <input
                  id="cd-name"
                  name="companyName"
                  type="text"
                  className="cd-input"
                  value={formData.companyName}
                  onChange={handleChange}
                  disabled={fieldsDisabled}
                />
              </div>

              <div className="cd-field">
                <label htmlFor="cd-desc">Company Description</label>
                <input
                  id="cd-desc"
                  name="companyDescription"
                  type="text"
                  className="cd-input"
                  value={formData.companyDescription}
                  onChange={handleChange}
                  disabled={fieldsDisabled}
                  placeholder="e.g. Dealer for David Pieris Motor Company"
                />
              </div>

              <div className="cd-field">
                <label htmlFor="cd-addr1">Address Line 1</label>
                <input
                  id="cd-addr1"
                  name="addressLine1"
                  type="text"
                  className="cd-input"
                  value={formData.addressLine1}
                  onChange={handleChange}
                  disabled={fieldsDisabled}
                />
              </div>

              <div className="cd-field">
                <label htmlFor="cd-addr2">Address Line 2</label>
                <input
                  id="cd-addr2"
                  name="addressLine2"
                  type="text"
                  className="cd-input"
                  value={formData.addressLine2}
                  onChange={handleChange}
                  disabled={fieldsDisabled}
                />
              </div>

              <div className="cd-field">
                <label htmlFor="cd-city">City</label>
                <input
                  id="cd-city"
                  name="city"
                  type="text"
                  className="cd-input"
                  value={formData.city}
                  onChange={handleChange}
                  disabled={fieldsDisabled}
                />
              </div>

              <div className="cd-field">
                <label htmlFor="cd-reg">Business Registration Number (Optional)</label>
                <input
                  id="cd-reg"
                  name="businessRegNo"
                  type="text"
                  className="cd-input"
                  value={formData.businessRegNo}
                  onChange={handleChange}
                  disabled={fieldsDisabled}
                />
              </div>

              <div className="cd-field">
                <label htmlFor="cd-tel1">Telephone Number 1</label>
                <input
                  id="cd-tel1"
                  name="telephone1"
                  type="text"
                  className="cd-input"
                  value={formData.telephone1}
                  onChange={handleChange}
                  disabled={fieldsDisabled}
                />
              </div>

              <div className="cd-field">
                <label htmlFor="cd-tel2">Telephone Number 2</label>
                <input
                  id="cd-tel2"
                  name="telephone2"
                  type="text"
                  className="cd-input"
                  value={formData.telephone2}
                  onChange={handleChange}
                  disabled={fieldsDisabled}
                />
              </div>

              <div className="cd-field">
                <label htmlFor="cd-mob">Mobile Number</label>
                <input
                  id="cd-mob"
                  name="mobileNumber"
                  type="text"
                  className="cd-input"
                  value={formData.mobileNumber}
                  onChange={handleChange}
                  disabled={fieldsDisabled}
                />
              </div>

              <div className="cd-field">
                <label htmlFor="cd-email">Email Address</label>
                <input
                  id="cd-email"
                  name="email"
                  type="email"
                  className="cd-input"
                  value={formData.email}
                  onChange={handleChange}
                  disabled={fieldsDisabled}
                />
              </div>

              <div className="cd-field full">
                <label htmlFor="cd-web">Website (Optional)</label>
                <input
                  id="cd-web"
                  name="website"
                  type="text"
                  className="cd-input"
                  value={formData.website}
                  onChange={handleChange}
                  disabled={fieldsDisabled}
                />
              </div>

              <div className="cd-field full">
                <label htmlFor="cd-f1">Bill Footer Description 1</label>
                <input
                  id="cd-f1"
                  name="billFooter1"
                  type="text"
                  className="cd-input"
                  value={formData.billFooter1}
                  onChange={handleChange}
                  disabled={fieldsDisabled}
                  placeholder="e.g. Thank you for your business!"
                />
              </div>

              <div className="cd-field full">
                <label htmlFor="cd-f2">Bill Footer Description 2</label>
                <input
                  id="cd-f2"
                  name="billFooter2"
                  type="text"
                  className="cd-input"
                  value={formData.billFooter2}
                  onChange={handleChange}
                  disabled={fieldsDisabled}
                  placeholder="e.g. Please keep this bill for future reference."
                />
              </div>

              <div className="cd-field full">
                <label htmlFor="cd-f3">Bill Footer Description 3</label>
                <input
                  id="cd-f3"
                  name="billFooter3"
                  type="text"
                  className="cd-input"
                  value={formData.billFooter3}
                  onChange={handleChange}
                  disabled={fieldsDisabled}
                  placeholder="e.g. No returns without the original bill."
                />
              </div>
            </div>

            <div className="cd-actions">
              <button
                type="button"
                className="cd-btn cd-btn-primary"
                disabled={isEditing || loading}
                onClick={handleEdit}
              >
                Edit
              </button>
              <button
                type="button"
                className="cd-btn cd-btn-success"
                disabled={!isEditing || saving || isConfigured}
                onClick={handleSaveOrUpdate}
              >
                {saving && !isConfigured ? 'Saving...' : 'Save'}
              </button>
              <button
                type="button"
                className="cd-btn cd-btn-success"
                disabled={!isEditing || saving || !isConfigured}
                onClick={handleSaveOrUpdate}
              >
                {saving && isConfigured ? 'Updating...' : 'Update'}
              </button>
              <button
                type="button"
                className="cd-btn"
                disabled={!isEditing || saving}
                onClick={handleCancel}
              >
                Cancel
              </button>
              <button
                type="button"
                className="cd-btn"
                disabled={!isEditing || isConfigured}
                onClick={handleClear}
                title="Clear unsaved form entries"
              >
                Clear
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default CompanyDetails;
