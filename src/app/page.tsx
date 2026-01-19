'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Play, Pause, RotateCcw, AlertTriangle, UserPlus, Database,
  Shield, Settings, Activity, Zap, Terminal, Info, Clock,
  RefreshCw, Users, Key, Ticket, GitBranch, CheckCircle,
  XCircle, Minimize2
} from 'lucide-react';

// Enhanced flow states with proper sequencing
const FLOW_STATES = {
  IDLE: 'idle',
  INGESTING: 'ingesting',
  VALIDATING_ID: 'validating_id',
  NEW_HIRE: 'new_hire',
  REHIRE: 'rehire',
  CREATING_IDENTITY: 'creating_identity',
  DISCOVERING_IDENTITY: 'discovering_identity',
  VALIDATING_NAME: 'validating_name',
  CHECKING_CONTRACTOR: 'checking_contractor',
  CHECKING_STATUS: 'checking_status',
  ENABLING_ACCOUNT: 'enabling_account',
  GENERATING_TAP: 'generating_tap',
  PROVISIONING_OKTA: 'provisioning_okta',
  WRITING_BACK: 'writing_back',
  NOTIFICATION: 'notification',
  EXCEPTION: 'exception'
};

// Exception types with full context
const EXCEPTION_TYPES = {
  INVALID_EMPLOYEE_ID: {
    type: 'INVALID_EMPLOYEE_ID',
    title: "Invalid Employee ID Format",
    description: "Employee ID must contain exactly 8 digits. ServiceNow ticket created for manual review.",
    resolution: "HR data correction required before reprocessing.",
    severity: 'high'
  },
  USER_CREATION_FAILED: {
    type: 'USER_CREATION_FAILED',
    title: "User Creation Failed",
    description: "ADManager Plus returned error: Duplicate SAMAccountName or attribute validation failure.",
    resolution: "Admin must resolve AD constraints before reprocessing.",
    severity: 'high'
  },
  USER_NOT_FOUND: {
    type: 'USER_NOT_FOUND',
    title: "User Not Found in Entra ID",
    description: "No matching account found with EmployeeID in Entra ID. This could indicate a sync gap or new identity.",
    resolution: "Security verification required to determine if this is a new identity or missing record.",
    severity: 'medium'
  },
  NAME_MISMATCH: {
    type: 'NAME_MISMATCH',
    title: "Name Mismatch Detected",
    description: "HR record name does not match Entra ID record. Potential identity collision risk.",
    resolution: "Manual verification required before proceeding to prevent account takeover.",
    severity: 'critical'
  },
  CONTRACTOR_ACCOUNT: {
    type: 'CONTRACTOR_ACCOUNT',
    title: "Contractor Account Detected",
    description: "Existing account is marked as Contractor type. Requires role conversion workflow.",
    resolution: "Apply 'Contractor to Employee' template and notify admin for manual review.",
    severity: 'medium'
  },
  ACCOUNT_ALREADY_ENABLED: {
    type: 'ACCOUNT_ALREADY_ENABLED',
    title: "Account Already Enabled",
    description: "User account is already active in Entra ID. Proceeding with credential generation.",
    resolution: "No action required. Continue with TAP generation workflow.",
    severity: 'info'
  }
};

// Complete API reference with accurate endpoints and payloads
const API_REFERENCE = {
  oracleIngest: {
    system: "Oracle PeopleSoft HR",
    action: "Data Ingestion",
    method: "SQL QUERY",
    endpoint: "SELECT * FROM PS_JOB WHERE CAYOFLAG = 'N' AND AGENCY = 'GA'",
    logic: `-- HR Database Query
SELECT EMPLOYEE_ID, FIRST_NAME, LAST_NAME,
       HIRE_DT, REHIRE_DT, FLAG1
FROM PS_JOB
WHERE CAYOFLAG = 'N'
  AND AGENCY = 'GA'
ORDER BY EFFDT DESC`
  },
  employeeIdValidation: {
    system: "Internal Logic",
    action: "ID Format Validation",
    method: "REGEX",
    endpoint: "N/A",
    logic: `// Employee ID must be exactly 8 digits
const isValid = /^\\d{8}$/.test(employeeId);
if (!isValid) {
  throw new Error('Invalid Employee ID format');
}`
  },
  logicGate: {
    system: "Internal Logic",
    action: "Path Selection",
    method: "EVALUATION",
    endpoint: "N/A",
    logic: `// Determine provisioning path based on FLAG1
if (userData.flag1 === "0") {
  // New Hire Path
  proceedTo('ADManager Plus Creation');
} else if (userData.flag1 === "1") {
  // Rehire Path
  proceedTo('Entra ID Discovery');
} else {
  throw new Error('Unknown user type');
}`
  },
  admpCreate: {
    system: "ManageEngine ADManager Plus",
    action: "Create User",
    method: "POST",
    endpoint: "https://dc2-admp.in.dc.gov/RestAPI/CreateUser",
    logic: `{
  "sAMAccountName": "jdoe1234",
  "userPrincipalName": "john.doe@agency.gov",
  "givenName": "John",
  "sn": "Doe",
  "displayName": "John Doe",
  "employeeID": "12345678",
  "department": "IT",
  "title": "Software Engineer",
  "manager": "CN=Jane Smith,OU=Management,DC=agency,DC=gov"
}`
  },
  entraSearch: {
    system: "Microsoft Entra ID",
    action: "Search User",
    method: "GET",
    endpoint: "https://graph.microsoft.com/v1.0/users?$filter=employeeId eq '{emplid}'&$select=id,displayName,userPrincipalName,employeeId,accountEnabled,userType",
    logic: `// Microsoft Graph API query
GET https://graph.microsoft.com/v1.0/users?
  $filter=employeeId eq '12345678'&
  $select=id,displayName,userPrincipalName,employeeId,accountEnabled,userType`
  },
  nameValidation: {
    system: "Internal Logic",
    action: "Identity Proofing",
    method: "COMPARISON",
    endpoint: "N/A",
    logic: `// Prevent identity collisions
const hrName = \`\${userData.firstName} \${userData.lastName}\`.toLowerCase();
const entraName = entraUser.displayName.toLowerCase();

if (hrName !== entraName) {
  // Flag potential identity collision
  throw new Error('Name mismatch detected');
}`
  },
  contractorCheck: {
    system: "Internal Logic",
    action: "Account Type Verification",
    method: "EVALUATION",
    endpoint: "N/A",
    logic: `// Contractor accounts require special handling
if (entraUser.userType === 'Contractor') {
  // Cannot automatically convert contractor to employee
  throw new Error('Contractor account requires manual conversion');
}`
  },
  statusCheck: {
    system: "Internal Logic",
    action: "Account Status Check",
    method: "EVALUATION",
    endpoint: "N/A",
    logic: `// Check if account is already enabled
if (entraUser.accountEnabled === true) {
  // Account is already active
  proceedTo('Generate TAP');
} else {
  // Account needs to be enabled first
  proceedTo('Enable Account');
}`
  },
  entraEnable: {
    system: "Microsoft Entra ID",
    action: "Enable Account",
    method: "PATCH",
    endpoint: "https://graph.microsoft.com/v1.0/users/{userId}",
    logic: `{
  "accountEnabled": true
}`
  },
  entraTAP: {
    system: "Microsoft Entra ID",
    action: "Generate Temporary Access Pass",
    method: "POST",
    endpoint: "https://graph.microsoft.com/v1.0/users/{userId}/authentication/temporaryAccessPassMethods",
    logic: `{
  "lifetimeInMinutes": 60,
  "isUsableOnce": true,
  "isUsable": true,
  "methodMode": "passwordless"
}`
  },
  oktaCreate: {
    system: "Okta",
    action: "Provision User",
    method: "POST",
    endpoint: "https://agency.okta.com/api/v1/users?activate=true",
    logic: `{
  "profile": {
    "firstName": "John",
    "lastName": "Doe",
    "email": "john.doe@agency.gov",
    "login": "john.doe@agency.gov",
    "employeeNumber": "12345678",
    "department": "IT",
    "title": "Software Engineer"
  },
  "credentials": {
    "activationToken": "{temporaryActivationToken}"
  }
}`
  },
  oracleUpdate: {
    system: "Oracle PeopleSoft HR",
    action: "Update Processing Flag",
    method: "SQL UPDATE",
    endpoint: "UPDATE PS_JOB SET CAYOFLAG = 'Y' WHERE EMPLOYEE_ID = '{emplid}'",
    logic: `-- Critical closed-loop operation
UPDATE PS_JOB
SET CAYOFLAG = 'Y',
    EMAIL_ADDRESS = 'john.doe@agency.gov',
    UPN = 'john.doe@agency.gov',
    PROCESS_DT = SYSDATE
WHERE EMPLOYEE_ID = '12345678'`
  },
  servicenowTicket: {
    system: "ServiceNow",
    action: "Create Incident Ticket",
    method: "POST",
    endpoint: "https://agency.service-now.com/api/now/table/incident",
    logic: `{
  "short_description": "IAM Automation Exception: {exceptionType}",
  "description": "Exception occurred during automated provisioning. Details: {exceptionDetails}",
  "urgency": "{severityLevel}",
  "impact": "3",
  "assignment_group": "IAM Support Team",
  "caller_id": "Automation Service Account",
  "correlation_id": "{workflowInstanceId}",
  "business_service": "Identity & Access Management"
}`
  }
};

// Mock data with realistic variations
const generateMockUserData = () => {
  const firstName = ["John", "Sarah", "Michael", "Emily", "David", "Jessica"][Math.floor(Math.random() * 6)];
  const lastName = ["Doe", "Smith", "Johnson", "Williams", "Brown", "Davis"][Math.floor(Math.random() * 6)];
  const isRehire = Math.random() > 0.5;

  return {
    firstName,
    lastName,
    employeeId: String(Math.floor(10000000 + Math.random() * 90000000)), // 8-digit ID
    hireDate: new Date(Date.now() - Math.floor(Math.random() * 365 * 24 * 60 * 60 * 1000)).toISOString().split('T')[0],
    agency: "GA",
    cayoFlag: "N",
    flag1: isRehire ? "1" : "0",
    entraUser: {
      id: `a1b2c3d4-e5f6-7890-g1h2-${Math.floor(Math.random() * 1000000000)}`,
      displayName: `${firstName} ${lastName}`,
      userPrincipalName: `${firstName.toLowerCase()}.${lastName.toLowerCase()}@agency.gov`,
      accountEnabled: Math.random() > 0.3, // 70% chance account is disabled for rehires
      employeeId: String(Math.floor(10000000 + Math.random() * 90000000)),
      userType: Math.random() > 0.1 ? "Member" : "Contractor", // 10% chance contractor
      jobTitle: "Software Engineer"
    }
  };
};

const App = () => {
  const [flowState, setFlowState] = useState(FLOW_STATES.IDLE);
  const [userData, setUserData] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [logs, setLogs] = useState([]);
  const [activeException, setActiveException] = useState(null);
  const [showInspector, setShowInspector] = useState(true);
  const [showIdentityPanel, setShowIdentityPanel] = useState(true);
  const [simulationSpeed, setSimulationSpeed] = useState(2); // 1-5 scale
  const animationRef = useRef(null);
  const svgContainerRef = useRef(null);
  const [dimensions, setDimensions] = useState({ width: 1200, height: 700 });
  const logIdRef = useRef(0);
  const isResettingRef = useRef(false);

  // Initialize userData on client side only to avoid hydration mismatch
  useEffect(() => {
    if (!userData && !isResettingRef.current) {
      setUserData(generateMockUserData());
    }
  }, []);

  // Responsive sizing
  useEffect(() => {
    const updateDimensions = () => {
      if (svgContainerRef.current) {
        const rect = svgContainerRef.current.getBoundingClientRect();
        setDimensions({ width: rect.width, height: rect.height });
      }
    };

    updateDimensions();
    window.addEventListener('resize', updateDimensions);
    return () => window.removeEventListener('resize', updateDimensions);
  }, []);

  const addLog = useCallback((message, type = 'info', details = null) => {
    const timestamp = new Date().toLocaleTimeString();
    logIdRef.current += 1;
    setLogs(prev => [...prev, {
      id: `log-${logIdRef.current}-${Date.now()}`,
      timestamp,
      message,
      type,
      details
    }]);
  }, []);

  const resetFlow = useCallback(() => {
    isResettingRef.current = true; // Signal that we're resetting
    setFlowState(FLOW_STATES.IDLE);
    setLogs([]);
    setActiveException(null);
    setIsPlaying(false);
    logIdRef.current = 0; // Reset log ID counter

    // Generate new user data and then reset the flag after a delay
    setUserData(generateMockUserData());
    setTimeout(() => {
      isResettingRef.current = false;
    }, 100);
  }, []);

  const triggerException = useCallback((exceptionKey) => {
    const exception = EXCEPTION_TYPES[exceptionKey];
    setActiveException(exception);
    setFlowState(FLOW_STATES.EXCEPTION);
    addLog(`Exception: ${exception.title}`, 'error', exception.description);
    setIsPlaying(false);
  }, [addLog]);

  const simulateFlow = useCallback(() => {
    // Guard clause: don't proceed if userData hasn't loaded yet
    if (!userData) return;

    switch(flowState) {
      case FLOW_STATES.IDLE:
        setFlowState(FLOW_STATES.INGESTING);
        addLog("Polling Oracle HR database for unprocessed records (CAYOFLAG='N', AGENCY='GA')");
        break;

      case FLOW_STATES.INGESTING:
        setFlowState(FLOW_STATES.VALIDATING_ID);
        addLog("Validating employee ID format (must be exactly 8 digits)");
        break;

      case FLOW_STATES.VALIDATING_ID:
        if (!/^\d{8}$/.test(userData.employeeId)) {
          triggerException('INVALID_EMPLOYEE_ID');
          return;
        }
        addLog("Employee ID validation successful");

        if (userData.flag1 === "0") {
          setFlowState(FLOW_STATES.NEW_HIRE);
          addLog("New Hire path selected (FLAG1=0)");
        } else {
          setFlowState(FLOW_STATES.REHIRE);
          addLog("Rehire path selected (FLAG1=1)");
        }
        break;

      case FLOW_STATES.NEW_HIRE:
        setFlowState(FLOW_STATES.CREATING_IDENTITY);
        addLog("Initiating identity creation via ADManager Plus REST API");
        break;

      case FLOW_STATES.REHIRE:
        setFlowState(FLOW_STATES.DISCOVERING_IDENTITY);
        addLog("Searching Entra ID for existing user with EmployeeID: " + userData.employeeId);
        break;

      case FLOW_STATES.CREATING_IDENTITY:
        // Simulate occasional failures with realistic error messages
        if (Math.random() < 0.1) {
          triggerException('USER_CREATION_FAILED');
          return;
        }
        setFlowState(FLOW_STATES.GENERATING_TAP);
        addLog("AD user created successfully. Account synced to Entra ID via AD Connect");
        break;

      case FLOW_STATES.DISCOVERING_IDENTITY:
        if (Math.random() < 0.08) {
          triggerException('USER_NOT_FOUND');
          return;
        }
        setFlowState(FLOW_STATES.VALIDATING_NAME);
        addLog("User found in Entra ID. Proceeding to identity proofing (name validation)");
        break;

      case FLOW_STATES.VALIDATING_NAME:
        if (Math.random() < 0.05) {
          triggerException('NAME_MISMATCH');
          return;
        }
        setFlowState(FLOW_STATES.CHECKING_CONTRACTOR);
        addLog("Name validation successful. Verifying account type (Contractor vs Employee)");
        break;

      case FLOW_STATES.CHECKING_CONTRACTOR:
        if (userData.entraUser.userType === "Contractor" || Math.random() < 0.05) {
          triggerException('CONTRACTOR_ACCOUNT');
          return;
        }
        setFlowState(FLOW_STATES.CHECKING_STATUS);
        addLog("Account type verified as Employee. Checking account status (enabled/disabled)");
        break;

      case FLOW_STATES.CHECKING_STATUS:
        if (userData.entraUser.accountEnabled) {
          setFlowState(FLOW_STATES.GENERATING_TAP);
          addLog("Account is already enabled. Proceeding to Temporary Access Pass generation");
        } else {
          setFlowState(FLOW_STATES.ENABLING_ACCOUNT);
          addLog("Account is disabled. Enabling account before credential generation");
        }
        break;

      case FLOW_STATES.ENABLING_ACCOUNT:
        setUserData(prev => ({
          ...prev,
          entraUser: {
            ...prev.entraUser,
            accountEnabled: true
          }
        }));
        setFlowState(FLOW_STATES.GENERATING_TAP);
        addLog("Account enabled successfully in Microsoft Entra ID");
        break;

      case FLOW_STATES.GENERATING_TAP:
        setFlowState(FLOW_STATES.PROVISIONING_OKTA);
        addLog("Temporary Access Pass (TAP) generated successfully with 60-minute lifetime");
        break;

      case FLOW_STATES.PROVISIONING_OKTA:
        setFlowState(FLOW_STATES.WRITING_BACK);
        addLog("User provisioned in Okta for SSO access to agency applications");
        break;

      case FLOW_STATES.WRITING_BACK:
        setUserData(prev => ({ ...prev, cayoFlag: 'Y' }));
        setFlowState(FLOW_STATES.NOTIFICATION);
        addLog("Oracle HR database updated successfully. CAYOFLAG set to 'Y' (Processed)");
        break;

      case FLOW_STATES.NOTIFICATION:
        addLog("Workflow completed successfully! Admin notified with TAP code and Okta details", 'success');
        setIsPlaying(false);
        break;

      default:
        break;
    }
  }, [flowState, userData, addLog, triggerException]);

  useEffect(() => {
    // Only auto-advance to next step if in auto-play mode
    if (isPlaying && flowState !== FLOW_STATES.EXCEPTION && flowState !== FLOW_STATES.NOTIFICATION) {
      const delay = 2000 / simulationSpeed;
      animationRef.current = setTimeout(simulateFlow, delay);
    }

    return () => {
      if (animationRef.current) clearTimeout(animationRef.current);
    };
  }, [isPlaying, flowState, simulationSpeed, simulateFlow]);

  const togglePlay = () => {
    if (!userData) return;

    if (flowState === FLOW_STATES.IDLE) {
      // Start the flow in step-by-step mode (not auto-play)
      setIsPlaying(false);
      simulateFlow();
    } else if (flowState === FLOW_STATES.EXCEPTION) {
      // Resume from where we left off before exception in step-by-step mode
      setActiveException(null);
      if (userData.flag1 === "0") {
        setFlowState(FLOW_STATES.CREATING_IDENTITY);
      } else {
        setFlowState(FLOW_STATES.DISCOVERING_IDENTITY);
      }
      setIsPlaying(false);
    } else {
      // Toggle auto-play mode
      setIsPlaying(!isPlaying);
    }
  };

  const continueToNextStep = () => {
    if (!userData) return;

    // Don't continue if already at terminal states
    if (flowState === FLOW_STATES.NOTIFICATION || flowState === FLOW_STATES.EXCEPTION) {
      return;
    }

    // Manually advance to next step without enabling auto-play
    simulateFlow();
  };

  const getCurrentApiDetails = () => {
    if (!userData) return null;

    switch(flowState) {
      case FLOW_STATES.INGESTING:
        return API_REFERENCE.oracleIngest;
      case FLOW_STATES.VALIDATING_ID:
        return API_REFERENCE.employeeIdValidation;
      case FLOW_STATES.NEW_HIRE:
      case FLOW_STATES.REHIRE:
        return API_REFERENCE.logicGate;
      case FLOW_STATES.CREATING_IDENTITY:
        return API_REFERENCE.admpCreate;
      case FLOW_STATES.DISCOVERING_IDENTITY:
        return {
          ...API_REFERENCE.entraSearch,
          endpoint: API_REFERENCE.entraSearch.endpoint.replace('{emplid}', userData.employeeId)
        };
      case FLOW_STATES.VALIDATING_NAME:
        return API_REFERENCE.nameValidation;
      case FLOW_STATES.CHECKING_CONTRACTOR:
        return API_REFERENCE.contractorCheck;
      case FLOW_STATES.CHECKING_STATUS:
        return API_REFERENCE.statusCheck;
      case FLOW_STATES.ENABLING_ACCOUNT:
        return {
          ...API_REFERENCE.entraEnable,
          endpoint: API_REFERENCE.entraEnable.endpoint.replace('{userId}', userData.entraUser.id)
        };
      case FLOW_STATES.GENERATING_TAP:
        return {
          ...API_REFERENCE.entraTAP,
          endpoint: API_REFERENCE.entraTAP.endpoint.replace('{userId}', userData.entraUser.id)
        };
      case FLOW_STATES.PROVISIONING_OKTA:
        return API_REFERENCE.oktaCreate;
      case FLOW_STATES.WRITING_BACK:
        return {
          ...API_REFERENCE.oracleUpdate,
          endpoint: API_REFERENCE.oracleUpdate.endpoint.replace('{emplid}', userData.employeeId)
        };
      case FLOW_STATES.EXCEPTION:
        return API_REFERENCE.servicenowTicket;
      default:
        return null;
    }
  };

  const getActivePaths = () => {
    if (!userData) return [];
    const paths = [];

    // Oracle to ADManager Plus (New Hire)
    if ([FLOW_STATES.NEW_HIRE, FLOW_STATES.CREATING_IDENTITY].includes(flowState)) {
      paths.push({
        id: 'newHirePath',
        from: { x: 450, y: 320 },
        to: { x: 650, y: 120 },
        color: 'blue',
        label: 'New Hire',
        isActive: true,
        dash: true
      });
    }

    // Oracle to Entra ID (Rehire)
    if ([FLOW_STATES.REHIRE, FLOW_STATES.DISCOVERING_IDENTITY, FLOW_STATES.VALIDATING_NAME,
         FLOW_STATES.CHECKING_CONTRACTOR, FLOW_STATES.CHECKING_STATUS].includes(flowState)) {
      paths.push({
        id: 'rehirePath',
        from: { x: 450, y: 320 },
        to: { x: 650, y: 520 },
        color: 'green',
        label: 'Rehire',
        isActive: true,
        dash: true
      });
    }

    // ADManager Plus to Entra ID (Sync)
    if (flowState === FLOW_STATES.GENERATING_TAP && userData.flag1 === "0") {
      paths.push({
        id: 'syncPath',
        from: { x: 650, y: 120 },
        to: { x: 650, y: 520 },
        color: 'purple',
        label: 'AD Sync',
        isActive: true,
        dash: true
      });
    }

    // Entra ID to Okta (Provisioning)
    if ((userData.flag1 === "1" && [FLOW_STATES.GENERATING_TAP, FLOW_STATES.PROVISIONING_OKTA].includes(flowState)) ||
        (userData.flag1 === "0" && flowState === FLOW_STATES.PROVISIONING_OKTA)) {
      paths.push({
        id: 'provisioningPath',
        from: { x: 650, y: 520 },
        to: { x: 880, y: 320 },
        color: 'teal',
        label: 'SSO Provisioning',
        isActive: true,
        dash: true
      });
    }

    // Okta to Oracle (Writeback) - only during WRITING_BACK state
    if (flowState === FLOW_STATES.WRITING_BACK) {
      paths.push({
        id: 'writebackPath',
        from: { x: 880, y: 320 },
        to: { x: 450, y: 320 },
        color: 'blue',
        label: 'HR Writeback',
        isActive: true,
        dash: true
      });
    }

    // Exception Paths
    if (activeException) {
      const exceptionPaths = [];

      if ([FLOW_STATES.VALIDATING_ID].includes(flowState)) {
        exceptionPaths.push({
          id: 'invalidIdPath',
          from: { x: 450, y: 320 },
          to: { x: 950, y: 600 },
          color: 'red',
          label: 'Invalid ID Format',
          isActive: true
        });
      }

      if ([FLOW_STATES.CREATING_IDENTITY].includes(flowState)) {
        exceptionPaths.push({
          id: 'creationFailedPath',
          from: { x: 650, y: 120 },
          to: { x: 950, y: 600 },
          color: 'red',
          label: 'Creation Failed',
          isActive: true
        });
      }

      if ([FLOW_STATES.DISCOVERING_IDENTITY, FLOW_STATES.VALIDATING_NAME,
           FLOW_STATES.CHECKING_CONTRACTOR, FLOW_STATES.CHECKING_STATUS].includes(flowState)) {
        exceptionPaths.push({
          id: 'validationFailedPath',
          from: { x: 650, y: 520 },
          to: { x: 950, y: 600 },
          color: 'red',
          label: 'Validation Failed',
          isActive: true
        });
      }

      return [...paths, ...exceptionPaths];
    }

    return paths;
  };

  // Generate path commands with better curves
  const getPathCommand = (from, to) => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;

    // Use curved paths for better visual flow
    if (Math.abs(dx) > Math.abs(dy)) {
      // Horizontal dominant paths
      return `M ${from.x} ${from.y} C ${from.x + dx/2} ${from.y}, ${to.x - dx/2} ${to.y}, ${to.x} ${to.y}`;
    } else {
      // Vertical dominant paths
      return `M ${from.x} ${from.y} C ${from.x} ${from.y + dy/2}, ${to.x} ${to.y - dy/2}, ${to.x} ${to.y}`;
    }
  };

  return (
    <div className="flex flex-col h-screen bg-gradient-to-br from-gray-900 to-gray-800 text-gray-100 overflow-hidden">
      <header className="bg-gray-800/80 backdrop-blur-sm p-4 border-b border-gray-700/50">
        <div className="flex justify-between items-center">
          <div className="flex items-center space-x-4">
            <div className="bg-blue-900/30 p-2 rounded-lg border border-blue-800/50">
              <Shield className="text-blue-400" size={32} />
            </div>
            <div>
              <h1 className="text-xl md:text-2xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-blue-400 to-green-400">
                IAM Automation Flow
              </h1>
              <p className="text-xs md:text-sm text-gray-400 mt-0.5">
                <span className="inline-flex items-center">
                  <Database className="w-3 h-3 mr-1" />
                  Oracle HR
                </span>
                <span className="mx-2">→</span>
                <span className="inline-flex items-center">
                  <Settings className="w-3 h-3 mr-1" />
                  ADManager Plus
                </span>
                <span className="mx-2">→</span>
                <span className="inline-flex items-center">
                  <Shield className="w-3 h-3 mr-1" />
                  Entra ID
                </span>
                <span className="mx-2">→</span>
                <span className="inline-flex items-center">
                  <UserPlus className="w-3 h-3 mr-1" />
                  Okta
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-3">
            <div className="flex items-center space-x-2 bg-gray-700/50 px-3 py-1.5 rounded-lg">
              <Clock size={16} className="text-yellow-400" />
              <span className="text-xs font-medium">Speed:</span>
              <input
                type="range"
                min="1"
                max="5"
                value={simulationSpeed}
                onChange={(e) => setSimulationSpeed(Number(e.target.value))}
                className="w-24 cursor-pointer accent-blue-500"
              />
            </div>

            {/* Mode indicator */}
            <div className={`flex items-center space-x-2 px-3 py-1.5 rounded-lg transition-all duration-300 ${
              isPlaying
                ? 'bg-green-900/30 border border-green-700/50'
                : 'bg-blue-900/30 border border-blue-700/50'
            }`}>
              {isPlaying ? (
                <>
                  <Activity size={16} className="text-green-400" />
                  <span className="text-xs font-medium text-green-300">Auto-Play</span>
                </>
              ) : (
                <>
                  <Pause size={16} className="text-blue-400" />
                  <span className="text-xs font-medium text-blue-300">Step-by-Step</span>
                </>
              )}
            </div>

            <button
              onClick={() => setShowInspector(!showInspector)}
              className={`p-2 rounded-lg transition-all duration-300 ${
                showInspector
                  ? 'bg-blue-600/20 text-blue-300 hover:bg-blue-600/30'
                  : 'bg-gray-700/50 text-gray-300 hover:bg-gray-600/50'
              }`}
              title={showInspector ? "Collapse Inspector" : "Expand Inspector"}
            >
              {showInspector ? <Minimize2 size={18} /> : <Terminal size={18} />}
            </button>

            <button
              onClick={resetFlow}
              className="p-2 bg-gray-700/50 hover:bg-gray-600/50 rounded-lg transition-colors"
              title="Reset Simulation"
            >
              <RotateCcw size={18} />
            </button>
          </div>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden relative">
        <div className="flex-1 relative" ref={svgContainerRef}>
          <div className="absolute inset-0 p-8">
            <svg
              viewBox={`0 0 ${dimensions.width} ${dimensions.height}`}
              className="w-full h-full"
            >
              {/* Grid background for visual reference */}
              <defs>
                <pattern id="smallGrid" width="20" height="20" patternUnits="userSpaceOnUse">
                  <path d="M 20 0 L 0 0 0 20" fill="none" stroke="rgba(75, 85, 99, 0.15)" strokeWidth="0.5" />
                </pattern>
                <pattern id="grid" width="100" height="100" patternUnits="userSpaceOnUse">
                  <rect width="100" height="100" fill="url(#smallGrid)" />
                  <path d="M 100 0 L 0 0 0 100" fill="none" stroke="rgba(75, 85, 99, 0.3)" strokeWidth="1" />
                </pattern>

                {/* Arrow markers */}
                <marker id="arrowBlue" markerWidth="10" markerHeight="10" refX="9" refY="3" orient="auto" markerUnits="strokeWidth">
                  <path d="M0,0 L0,6 L9,3 z" fill="#3b82f6" />
                </marker>
                <marker id="arrowGreen" markerWidth="10" markerHeight="10" refX="9" refY="3" orient="auto" markerUnits="strokeWidth">
                  <path d="M0,0 L0,6 L9,3 z" fill="#10b981" />
                </marker>
                <marker id="arrowPurple" markerWidth="10" markerHeight="10" refX="9" refY="3" orient="auto" markerUnits="strokeWidth">
                  <path d="M0,0 L0,6 L9,3 z" fill="#8b5cf6" />
                </marker>
                <marker id="arrowTeal" markerWidth="10" markerHeight="10" refX="9" refY="3" orient="auto" markerUnits="strokeWidth">
                  <path d="M0,0 L0,6 L9,3 z" fill="#14b8a6" />
                </marker>
                <marker id="arrowRed" markerWidth="10" markerHeight="10" refX="9" refY="3" orient="auto" markerUnits="strokeWidth">
                  <path d="M0,0 L0,6 L9,3 z" fill="#ef4444" />
                </marker>
              </defs>

              {/* Background grid */}
              <rect width="100%" height="100%" fill="url(#grid)" opacity="0.2" />

              {/* Animated paths */}
              {getActivePaths().map(path => {
                const pathCommand = getPathCommand(path.from, path.to);
                const colorClass = path.color === 'blue' ? '#3b82f6' :
                                 path.color === 'green' ? '#10b981' :
                                 path.color === 'purple' ? '#8b5cf6' :
                                 path.color === 'teal' ? '#14b8a6' : '#ef4444';

                return (
                  <g key={path.id}>
                    <motion.path
                      d={pathCommand}
                      fill="none"
                      stroke={colorClass}
                      strokeWidth={path.isActive ? 3 : 1.5}
                      strokeOpacity={path.isActive ? 1 : 0.5}
                      markerEnd={path.isActive ? `url(#arrow${path.color.charAt(0).toUpperCase() + path.color.slice(1)})` : "none"}
                      strokeDasharray={path.dash && path.isActive ? "8, 4" : "0"}
                      initial={{ pathLength: 0 }}
                      animate={{
                        pathLength: path.isActive ? 1 : 0,
                        strokeDashoffset: path.dash && path.isActive ? [0, -12] : 0
                      }}
                      transition={{
                        duration: path.isActive ? 1.5 : 0.5,
                        ease: "easeInOut"
                      }}
                    />

                    {path.isActive && path.label && (
                      <motion.text
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ delay: 0.5 }}
                        className="text-xs font-medium"
                      >
                        {path.id === 'writebackPath' ? (
                          // For writeback, use centered text at midpoint (need path for textPath reference)
                          <>
                            <path
                              id={`path-${path.id}`}
                              d={pathCommand}
                              fill="none"
                              stroke="none"
                            />
                            <textPath
                              href={`#path-${path.id}`}
                              startOffset="50%"
                              textAnchor="middle"
                              fill={colorClass}
                            >
                              {path.label}
                            </textPath>
                          </>
                        ) : (
                          // For all other paths, use textPath centered
                          <>
                            <textPath
                              href={`#path-${path.id}`}
                              startOffset="50%"
                              textAnchor="middle"
                              fill={colorClass}
                            >
                              {path.label}
                            </textPath>
                            <path
                              id={`path-${path.id}`}
                              d={pathCommand}
                              fill="none"
                              stroke="none"
                            />
                          </>
                        )}
                      </motion.text>
                    )}
                  </g>
                );
              })}

              {/* System nodes with enhanced styling */}
              <FlowNode
                x={450}
                y={320}
                title="Oracle HR"
                description="Source of Truth"
                color="#3b82f6"
                icon={<Database size={28} />}
                isActive={flowState === FLOW_STATES.INGESTING || flowState === FLOW_STATES.WRITING_BACK}
                isCompleted={flowState !== FLOW_STATES.IDLE && flowState !== FLOW_STATES.INGESTING}
                systemType="Database"
              />

              <FlowNode
                x={650}
                y={120}
                title="ADManager Plus"
                description="On-Prem AD"
                color="#8b5cf6"
                icon={<Settings size={28} />}
                isActive={flowState === FLOW_STATES.CREATING_IDENTITY}
                isCompleted={flowState === FLOW_STATES.GENERATING_TAP && userData?.flag1 === "0"}
                systemType="Directory"
              />

              <FlowNode
                x={650}
                y={520}
                title="Entra ID"
                description="Cloud Identity"
                color="#10b981"
                icon={<Shield size={28} />}
                isActive={flowState === FLOW_STATES.DISCOVERING_IDENTITY ||
                         flowState === FLOW_STATES.VALIDATING_NAME ||
                         flowState === FLOW_STATES.CHECKING_CONTRACTOR ||
                         flowState === FLOW_STATES.CHECKING_STATUS ||
                         flowState === FLOW_STATES.ENABLING_ACCOUNT ||
                         flowState === FLOW_STATES.GENERATING_TAP}
                isCompleted={flowState === FLOW_STATES.PROVISIONING_OKTA || flowState === FLOW_STATES.WRITING_BACK}
                hasStatus={userData?.flag1 === "1"}
                status={userData?.entraUser?.accountEnabled ? 'enabled' : 'disabled'}
                accountType={userData?.entraUser?.userType}
              />

              <FlowNode
                x={880}
                y={320}
                title="Okta"
                description="SSO & Apps"
                color="#eab308"
                icon={<UserPlus size={28} />}
                isActive={flowState === FLOW_STATES.PROVISIONING_OKTA}
                isCompleted={flowState === FLOW_STATES.WRITING_BACK}
                systemType="SSO"
              />

              <FlowNode
                x={950}
                y={600}
                title="ServiceNow"
                description="Exception Handling"
                color="#ef4444"
                icon={<AlertTriangle size={28} />}
                isActive={flowState === FLOW_STATES.EXCEPTION}
                isCompleted={false}
                hasException={!!activeException}
                exceptionType={activeException?.type}
              />

              {/* Legend - repositioned to fit new layout */}
              <g transform="translate(50, 30)">
                <rect width="200" height="140" rx="10" fill="rgba(31, 41, 55, 0.9)" stroke="rgba(55, 65, 81, 0.8)" strokeWidth="2" />
                <text x="20" y="30" className="fill-gray-300 text-sm font-bold">Flow Legend</text>

                <g transform="translate(20, 50)">
                  <line x1="0" y1="0" x2="40" y2="0" stroke="#3b82f6" strokeWidth="2.5" markerEnd="url(#arrowBlue)" />
                  <text x="50" y="5" className="fill-gray-300 text-xs">New Hire Path</text>
                </g>

                <g transform="translate(20, 75)">
                  <line x1="0" y1="0" x2="40" y2="0" stroke="#10b981" strokeWidth="2.5" markerEnd="url(#arrowGreen)" />
                  <text x="50" y="5" className="fill-gray-300 text-xs">Rehire Path</text>
                </g>

                <g transform="translate(20, 100)">
                  <line x1="0" y1="0" x2="40" y2="0" stroke="#14b8a6" strokeWidth="2.5" markerEnd="url(#arrowTeal)" strokeDasharray="6,3" />
                  <text x="50" y="5" className="fill-gray-300 text-xs">SSO Provisioning</text>
                </g>

                <g transform="translate(20, 125)">
                  <line x1="0" y1="0" x2="40" y2="0" stroke="#ef4444" strokeWidth="2.5" markerEnd="url(#arrowRed)" />
                  <text x="50" y="5" className="fill-gray-300 text-xs">Exception Path</text>
                </g>
              </g>
            </svg>
          </div>

          {/* Identity Record Panel - FIXED: Moved to bottom-left corner to avoid overlap with flowchart */}
          <div className="absolute bottom-6 left-6 bg-gray-800/90 backdrop-blur-sm rounded-xl shadow-xl border border-gray-700/50 p-4 max-w-xs w-full z-10">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold flex items-center text-blue-300 text-sm">
                <Activity className="mr-2" size={16} />
                Identity Record
              </h3>
              <button
                onClick={() => setShowIdentityPanel(!showIdentityPanel)}
                className="text-gray-400 hover:text-white transition-colors"
              >
                <Minimize2 size={16} />
              </button>
            </div>

            {showIdentityPanel && (
              <>
                {!userData ? (
                  <div className="text-center py-8 text-gray-500 text-sm">
                    <div className="animate-pulse">Loading user data...</div>
                  </div>
                ) : (
                  <>
                    <div className="mb-2">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        userData.flag1 === "0"
                          ? "bg-blue-900/50 text-blue-300"
                          : "bg-green-900/50 text-green-300"
                      }`}>
                        {userData.flag1 === "0" ? "New Hire" : "Rehire"}
                      </span>
                    </div>

                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <span className="text-gray-400 text-xs block">Name:</span>
                          <div className="font-medium text-sm mt-0.5 truncate">{userData.firstName} {userData.lastName}</div>
                        </div>
                        <div>
                          <span className="text-gray-400 text-xs block">Employee ID:</span>
                          <div className="font-mono bg-gray-900/50 px-1.5 py-0.5 rounded text-sm mt-0.5">{userData.employeeId}</div>
                        </div>
                        <div>
                          <span className="text-gray-400 text-xs block">Hire Date:</span>
                          <div className="text-sm mt-0.5">{userData.hireDate}</div>
                        </div>
                        <div>
                          <span className="text-gray-400 text-xs block">Agency:</span>
                          <div className="font-medium text-blue-300 text-sm mt-0.5">{userData.agency}</div>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-gray-700">
                        <div className="flex justify-between items-center text-xs mb-1">
                          <span className="text-gray-400">CAYO Flag:</span>
                          <span className={`font-medium text-xs ${
                            userData.cayoFlag === 'Y' ? 'text-green-400' : 'text-yellow-400'
                          }`}>
                            {userData.cayoFlag === 'Y' ? 'PROCESSED ✓' : 'PENDING →'}
                          </span>
                        </div>
                        <div className="flex justify-between items-center text-xs">
                          <span className="text-gray-400">Current State:</span>
                          <span className="font-medium text-purple-400 text-xs">{flowState.replace(/_/g, ' ')}</span>
                        </div>
                      </div>

                      {userData.flag1 === "1" && (
                        <div className="pt-2 border-t border-gray-700 space-y-1">
                          <div className="flex justify-between items-center text-xs">
                            <span className="text-gray-400">Entra Account Status:</span>
                            <span className={`px-2 py-0.5 rounded text-xs ${
                              userData.entraUser.accountEnabled
                                ? 'bg-green-900/50 text-green-300'
                                : 'bg-yellow-900/50 text-yellow-300'
                            }`}>
                              {userData.entraUser.accountEnabled ? 'ENABLED' : 'DISABLED'}
                            </span>
                          </div>
                          <div className="flex justify-between items-center text-xs">
                            <span className="text-gray-400">Account Type:</span>
                            <span className={`px-2 py-0.5 rounded text-xs ${
                              userData.entraUser.userType === "Contractor"
                                ? 'bg-red-900/50 text-red-300'
                                : 'bg-blue-900/50 text-blue-300'
                            }`}>
                              {userData.entraUser.userType}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {/* Enhanced System Inspector */}
        {showInspector && (
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: "28rem" }}
            transition={{ duration: 0.3 }}
            className="bg-gray-900/95 backdrop-blur-sm border-l border-gray-700/50 flex flex-col min-w-[28rem] z-20"
          >
            <div className="p-4 border-b border-gray-700/50 flex justify-between items-center">
              <h2 className="font-bold text-lg flex items-center text-yellow-400">
                <Terminal className="mr-2" size={20} />
                System Inspector
              </h2>
              <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                flowState === FLOW_STATES.EXCEPTION
                  ? 'bg-red-900/50 text-red-300'
                  : flowState === FLOW_STATES.NOTIFICATION
                    ? 'bg-green-900/50 text-green-300'
                    : 'bg-blue-900/50 text-blue-300'
              }`}>
                {flowState.replace(/_/g, ' ')}
              </span>
            </div>

            <div className="flex-1 overflow-auto p-4 space-y-4">
              {/* Current Operation Panel */}
              {getCurrentApiDetails() && (
                <div className="bg-gray-800/50 backdrop-blur-sm rounded-xl border border-gray-700/50 overflow-hidden">
                  <div className="bg-gradient-to-r from-blue-900/50 to-blue-800/50 px-4 py-3 border-b border-blue-700/50 flex items-center">
                    <Zap size={18} className="text-blue-400 mr-2" />
                    <h3 className="font-bold text-blue-300">Current Operation</h3>
                  </div>

                  <div className="p-4 space-y-3">
                    <div className="grid grid-cols-2 gap-3 text-sm">
                      <div>
                        <span className="text-gray-400 text-xs">System</span>
                        <div className="font-medium text-blue-300 mt-1">{getCurrentApiDetails().system}</div>
                      </div>
                      <div>
                        <span className="text-gray-400 text-xs">Action</span>
                        <div className="font-medium text-green-400 mt-1">{getCurrentApiDetails().action}</div>
                      </div>
                      <div>
                        <span className="text-gray-400 text-xs">Method</span>
                        <div className="font-mono bg-gray-900/50 px-2.5 py-1.5 rounded w-fit mt-1">
                          {getCurrentApiDetails().method}
                        </div>
                      </div>
                      <div>
                        <span className="text-gray-400 text-xs">Endpoint</span>
                        <div className="font-mono text-xs text-blue-300 bg-gray-900/50 p-2 rounded break-all mt-1">
                          {getCurrentApiDetails().endpoint}
                        </div>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center mb-2">
                        <span className="text-gray-400 text-xs mr-2">Logic / Payload</span>
                        <GitBranch size={14} className="text-purple-400" />
                      </div>
                      <div className="bg-gray-900/70 p-3.5 rounded-lg font-mono text-xs overflow-x-auto max-h-48 whitespace-pre-wrap break-words">
                        <pre className="text-blue-300">
                          {getCurrentApiDetails().logic}
                        </pre>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Exception Panel */}
              {activeException && (
                <div className={`rounded-xl overflow-hidden border-2 ${
                  activeException.severity === 'critical'
                    ? 'border-red-500/50'
                    : activeException.severity === 'high'
                      ? 'border-orange-500/50'
                      : activeException.severity === 'info'
                        ? 'border-blue-500/50'
                        : 'border-yellow-500/50'
                }`}>
                  <div className={`px-4 py-3 flex items-center ${
                    activeException.severity === 'critical'
                      ? 'bg-red-900/30'
                      : activeException.severity === 'high'
                        ? 'bg-orange-900/30'
                        : activeException.severity === 'info'
                          ? 'bg-blue-900/30'
                          : 'bg-yellow-900/30'
                  }`}>
                    <AlertTriangle size={18} className={`mr-2 ${
                      activeException.severity === 'critical'
                        ? 'text-red-400'
                        : activeException.severity === 'high'
                          ? 'text-orange-400'
                          : activeException.severity === 'info'
                            ? 'text-blue-400'
                            : 'text-yellow-400'
                    }`} />
                    <h3 className="font-bold text-lg">
                      {activeException.title}
                    </h3>
                  </div>

                  <div className="p-4 space-y-3 bg-gray-800/50">
                    <p className="text-sm text-gray-300">{activeException.description}</p>

                    <div>
                      <div className="flex items-center mb-1">
                        <Ticket size={14} className="text-blue-400 mr-1" />
                        <span className="text-xs text-gray-400 font-medium">Resolution Path</span>
                      </div>
                      <p className="text-sm text-blue-300 pl-5 mt-1">{activeException.resolution}</p>
                    </div>

                    <div className="mt-3 pt-3 border-t border-gray-700">
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-gray-400 font-medium flex items-center">
                          <RefreshCw size={14} className="mr-1" />
                          Recovery Action
                        </span>
                        <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                          activeException.severity === 'critical'
                            ? 'bg-red-900/50 text-red-300'
                            : activeException.severity === 'high'
                              ? 'bg-orange-900/50 text-orange-300'
                              : 'bg-blue-900/50 text-blue-300'
                        }`}>
                          ServiceNow Ticket Created
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Activity Log Panel */}
              <div className="bg-gray-800/50 backdrop-blur-sm rounded-xl border border-gray-700/50 overflow-hidden">
                <div className="bg-gradient-to-r from-yellow-900/50 to-yellow-800/50 px-4 py-3 border-b border-yellow-700/50 flex items-center">
                  <Activity size={18} className="text-yellow-400 mr-2" />
                  <h3 className="font-bold text-yellow-300">Activity Log</h3>
                </div>

                <div className="p-3 max-h-80 overflow-y-auto">
                  {logs.length === 0 ? (
                    <div className="text-center py-6 text-gray-500 text-sm">
                      <div className="mb-2">▶️ Start simulation to see activity</div>
                      <div className="text-xs text-gray-400">The workflow will show real-time IAM operations</div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {logs.map((log, index) => (
                        <motion.div
                          key={log.id}
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ delay: index * 0.05 }}
                          className={`p-2.5 rounded-lg border ${
                            log.type === 'error'
                              ? 'bg-red-900/30 border-red-700/50'
                              : log.type === 'success'
                                ? 'bg-green-900/30 border-green-700/50'
                                : 'bg-gray-900/50 border-gray-700/50'
                          }`}
                        >
                          <div className="flex items-start">
                            <div className="flex-shrink-0 mr-2.5 mt-0.5">
                              {log.type === 'error' ? (
                                <XCircle size={16} className="text-red-400" />
                              ) : log.type === 'success' ? (
                                <CheckCircle size={16} className="text-green-400" />
                              ) : (
                                <div className="w-2 h-2 mt-1.5 rounded-full bg-blue-400" />
                              )}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-baseline">
                                <span className={`text-xs font-mono mr-2 flex-shrink-0 ${
                                  log.type === 'error' ? 'text-red-400' :
                                  log.type === 'success' ? 'text-green-400' : 'text-gray-400'
                                }`}>
                                  {log.timestamp}
                                </span>
                                <span className={`text-sm font-medium break-words ${
                                  log.type === 'error' ? 'text-red-300' :
                                  log.type === 'success' ? 'text-green-300' : 'text-gray-200'
                                }`}>
                                  {log.message}
                                </span>
                              </div>
                              {log.details && (
                                <div className="mt-1.5 text-xs text-gray-400 pl-6 border-l-2 border-blue-500/30 break-words">
                                  {log.details}
                                </div>
                              )}
                            </div>
                          </div>
                        </motion.div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </div>

      {/* Enhanced Controls */}
      <div className="bg-gray-800/80 backdrop-blur-sm p-4 border-t border-gray-700/50 flex flex-col md:flex-row justify-between items-center gap-3">
        <div className="flex flex-wrap gap-3">
          {/* Continue button - shows when paused and not at terminal states */}
          {!isPlaying && flowState !== FLOW_STATES.IDLE && flowState !== FLOW_STATES.EXCEPTION && flowState !== FLOW_STATES.NOTIFICATION && (
            <button
              onClick={continueToNextStep}
              className="flex items-center px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-medium transition-all duration-200 shadow-lg shadow-emerald-500/20"
            >
              <Play size={18} className="mr-2.5" />
              Continue to Next Step
            </button>
          )}

          {/* Auto-Play / Pause button */}
          <button
            onClick={togglePlay}
            className={`flex items-center px-5 py-2.5 rounded-lg font-medium transition-all duration-200 ${
              isPlaying
                ? 'bg-yellow-600 hover:bg-yellow-700 text-white shadow-lg shadow-yellow-500/20'
                : flowState === FLOW_STATES.IDLE || flowState === FLOW_STATES.EXCEPTION
                  ? 'bg-green-600 hover:bg-green-700 text-white shadow-lg shadow-green-500/20'
                  : 'bg-blue-600 hover:bg-blue-700 text-white shadow-lg shadow-blue-500/20'
            }`}
          >
            {isPlaying ? (
              <>
                <Pause size={18} className="mr-2.5" />
                Pause Auto-Play
              </>
            ) : flowState === FLOW_STATES.IDLE ? (
              <>
                <Play size={18} className="mr-2.5" />
                Start Flow
              </>
            ) : flowState === FLOW_STATES.EXCEPTION ? (
              <>
                <RefreshCw size={18} className="mr-2.5" />
                Resume Flow
              </>
            ) : (
              <>
                <Activity size={18} className="mr-2.5" />
                Enable Auto-Play
              </>
            )}
          </button>

          <button
            onClick={resetFlow}
            className="flex items-center px-5 py-2.5 bg-gray-700 hover:bg-gray-600 text-white rounded-lg font-medium transition-colors"
          >
            <RotateCcw size={18} className="mr-2.5" />
            Reset Flow
          </button>

          <button
            onClick={() => setUserData(generateMockUserData())}
            disabled={flowState !== FLOW_STATES.IDLE}
            className={`flex items-center px-5 py-2.5 rounded-lg font-medium transition-colors ${
              flowState === FLOW_STATES.IDLE
                ? 'bg-purple-600 hover:bg-purple-700 text-white'
                : 'bg-gray-800 text-gray-500 cursor-not-allowed'
            }`}
          >
            <Users size={18} className="mr-2.5" />
            New Identity
          </button>
        </div>

        <div className="flex flex-wrap gap-3 items-center">
          {[
            { state: FLOW_STATES.VALIDATING_ID, exception: 'INVALID_EMPLOYEE_ID', label: 'Invalid ID' },
            { state: FLOW_STATES.CREATING_IDENTITY, exception: 'USER_CREATION_FAILED', label: 'Creation Error' },
            { state: FLOW_STATES.DISCOVERING_IDENTITY, exception: 'USER_NOT_FOUND', label: 'User Not Found' },
            { state: FLOW_STATES.VALIDATING_NAME, exception: 'NAME_MISMATCH', label: 'Name Mismatch' },
            { state: FLOW_STATES.CHECKING_CONTRACTOR, exception: 'CONTRACTOR_ACCOUNT', label: 'Contractor' }
          ].map(({ state, exception, label }) => (
            flowState === state && (
              <button
                key={exception}
                onClick={() => triggerException(exception)}
                className="flex items-center px-4 py-2 bg-red-800/70 hover:bg-red-700 text-white rounded-lg text-sm font-medium transition-colors group"
              >
                <AlertTriangle size={18} className="mr-2 text-red-300 group-hover:animate-pulse" />
                Trigger {label}
              </button>
            )
          ))}

          {flowState === FLOW_STATES.GENERATING_TAP && (
            <button
              onClick={() => {
                addLog("TAP generation bypassed for testing", 'info');
                setFlowState(FLOW_STATES.PROVISIONING_OKTA);
              }}
              className="flex items-center px-4 py-2 bg-blue-800/70 hover:bg-blue-700 text-white rounded-lg text-sm font-medium transition-colors"
            >
              <Key size={18} className="mr-2" />
              Skip TAP Generation
            </button>
          )}
        </div>
      </div>

      {/* Attribution */}
      <div className="bg-gray-800/80 backdrop-blur-sm px-4 py-2 text-center border-t border-gray-700/50">
        <p className="text-xs text-gray-400">
          Created and Designed by <span className="text-blue-400 font-medium">Dwai</span>
        </p>
      </div>
    </div>
  );
};

// Enhanced Flow Node Component with better visuals and spacing - FIXED: Properly positioned labels and badges
const FlowNode = ({
  x,
  y,
  title,
  description,
  color,
  icon,
  isActive,
  isCompleted,
  hasStatus = false,
  status = 'disabled',
  accountType = 'Member',
  hasException = false,
  exceptionType = null,
  systemType = ''
}) => {
  const gradientId = `gradient-${title.replace(/\s+/g, '-')}`;
  const glowId = `glow-${title.replace(/\s+/g, '-')}`;

  return (
    <g transform={`translate(${x}, ${y})`}>
      {/* Glow effect for active nodes */}
      {isActive && (
        <filter id={glowId}>
          <feGaussianBlur in="SourceGraphic" stdDeviation="4" result="blur" />
          <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7" result="glow" />
          <feBlend in="SourceGraphic" in2="glow" mode="screen" />
        </filter>
      )}

      {/* Node background with gradient */}
      <defs>
        <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={color} stopOpacity="0.9" />
          <stop offset="100%" stopColor={color} stopOpacity="0.6" />
        </linearGradient>
      </defs>

      <motion.circle
        r="55"
        fill={isActive ? `url(#${gradientId})` : isCompleted ? 'rgba(55, 65, 81, 0.8)' : 'rgba(31, 41, 55, 0.9)'}
        stroke={isActive ? color : isCompleted ? '#3b82f6' : 'rgba(55, 65, 81, 0.8)'}
        strokeWidth={isActive ? 3.5 : isCompleted ? 2.5 : 2}
        filter={isActive ? `url(#${glowId})` : 'none'}
        animate={{
          scale: isActive ? [1, 1.1, 1] : 1,
          opacity: isActive ? 1 : isCompleted ? 0.9 : 0.7
        }}
        transition={{
          duration: isActive ? 2 : 0.3,
          repeat: isActive ? Infinity : 0,
          ease: "easeInOut"
        }}
      />

      {/* Status indicator ring for Entra ID node */}
      {hasStatus && (
        <circle
          r="62"
          fill="none"
          stroke={status === 'enabled' ? '#10b981' : '#f59e0b'}
          strokeWidth="3"
          strokeDasharray={status === 'enabled' ? "100, 0" : "60, 40"}
        />
      )}

      {/* Exception indicator ring */}
      {hasException && (
        <circle
          r="68"
          fill="none"
          stroke="#ef4444"
          strokeWidth="2.5"
          strokeDasharray="8, 4"
        />
      )}

      {/* Icon container - increased size and spacing */}
      <foreignObject x="-28" y="-28" width="56" height="56">
        <div className="flex items-center justify-center w-full h-full rounded-full bg-black/30 backdrop-blur-sm">
          <div className={`p-3 rounded-full ${
            isActive
              ? 'bg-white/25'
              : isCompleted
                ? 'bg-green-900/40'
                : 'bg-gray-800/60'
          }`}>
            {React.cloneElement(icon, {
              className: isActive
                ? `text-white transition-all duration-300 transform scale-110`
                : `text-gray-200`,
              size: 28
            })}
          </div>
        </div>
      </foreignObject>

      {/* Title and description - FIXED: Better vertical spacing to avoid overlap with badges */}
      <text y="75" textAnchor="middle" className="fill-white text-base font-bold">{title}</text>
      <text y="95" textAnchor="middle" className="fill-blue-300 text-sm">{description}</text>

      {/* Status badges - FIXED: Repositioned with better spacing to avoid overlap */}
      {hasStatus && (
        <g transform="translate(50, -50)">
          <rect width="85" height="26" rx="6" fill="rgba(17, 24, 39, 0.95)" stroke={status === 'enabled' ? '#10b981' : '#f59e0b'} strokeWidth="1.5" />
          <text x="42.5" y="17" textAnchor="middle" className={`text-xs font-medium ${
            status === 'enabled' ? 'fill-green-400' : 'fill-yellow-400'
          }`}>
            {status.toUpperCase()}
          </text>
        </g>
      )}

      {accountType === 'Contractor' && (
        <g transform="translate(-50, -50)">
          <rect width="95" height="26" rx="6" fill="rgba(17, 24, 39, 0.95)" stroke="#ef4444" strokeWidth="1.5" />
          <text x="47.5" y="17" textAnchor="middle" className="fill-red-400 text-xs font-medium">
            CONTRACTOR
          </text>
        </g>
      )}

      {hasException && exceptionType && (
        <g transform="translate(0, -50)">
          <rect width="100" height="26" rx="6" fill="rgba(17, 24, 39, 0.97)" stroke="#ef4444" strokeWidth="1.5" />
          <text x="50" y="17" textAnchor="middle" className="fill-red-400 text-xs font-medium">
            EXCEPTION
          </text>
        </g>
      )}

      {/* System type badge - FIXED: Positioned below description to avoid overlap */}
      {systemType && (
        <g transform="translate(0, 115)">
          <rect width="90" height="24" rx="5" fill="rgba(17, 24, 39, 0.9)" stroke="rgba(59, 130, 246, 0.5)" strokeWidth="1" />
          <text x="45" y="16" textAnchor="middle" className="fill-blue-400 text-xs">
            {systemType}
          </text>
        </g>
      )}
    </g>
  );
};

export default App;
