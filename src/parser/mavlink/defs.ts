/**
 * Wire layout of the MAVLink messages the .tlog reader uses (fields in wire order,
 * extension fields last). Generated from the pymavlink ardupilotmega dialect.
 * Type codes: f float, d double, c char, b/B int8/uint8, h/H int16/uint16,
 * i/I int32/uint32, q/Q int64/uint64. Third value = array length (0 = scalar).
 */
export type FieldType = 'f' | 'd' | 'c' | 'b' | 'B' | 'h' | 'H' | 'i' | 'I' | 'q' | 'Q';
export interface MsgDef {
  name: string;
  crcExtra: number;
  fields: [string, FieldType, number][];
}

export const DEFS: Record<number, MsgDef> = {
  0: { name: 'HEARTBEAT', crcExtra: 50, fields: [['custom_mode','I',0], ['type','B',0], ['autopilot','B',0], ['base_mode','B',0], ['system_status','B',0], ['mavlink_version','B',0]] },
  1: { name: 'SYS_STATUS', crcExtra: 124, fields: [['onboard_control_sensors_present','I',0], ['onboard_control_sensors_enabled','I',0], ['onboard_control_sensors_health','I',0], ['load','H',0], ['voltage_battery','H',0], ['current_battery','h',0], ['drop_rate_comm','H',0], ['errors_comm','H',0], ['errors_count1','H',0], ['errors_count2','H',0], ['errors_count3','H',0], ['errors_count4','H',0], ['battery_remaining','b',0], ['onboard_control_sensors_present_extended','I',0], ['onboard_control_sensors_enabled_extended','I',0], ['onboard_control_sensors_health_extended','I',0]] },
  2: { name: 'SYSTEM_TIME', crcExtra: 137, fields: [['time_unix_usec','Q',0], ['time_boot_ms','I',0]] },
  22: { name: 'PARAM_VALUE', crcExtra: 220, fields: [['param_value','f',0], ['param_count','H',0], ['param_index','H',0], ['param_id','c',16], ['param_type','B',0]] },
  24: { name: 'GPS_RAW_INT', crcExtra: 24, fields: [['time_usec','Q',0], ['lat','i',0], ['lon','i',0], ['alt','i',0], ['eph','H',0], ['epv','H',0], ['vel','H',0], ['cog','H',0], ['fix_type','B',0], ['satellites_visible','B',0], ['alt_ellipsoid','i',0], ['h_acc','I',0], ['v_acc','I',0], ['vel_acc','I',0], ['hdg_acc','I',0], ['yaw','H',0]] },
  29: { name: 'SCALED_PRESSURE', crcExtra: 115, fields: [['time_boot_ms','I',0], ['press_abs','f',0], ['press_diff','f',0], ['temperature','h',0], ['temperature_press_diff','h',0]] },
  30: { name: 'ATTITUDE', crcExtra: 39, fields: [['time_boot_ms','I',0], ['roll','f',0], ['pitch','f',0], ['yaw','f',0], ['rollspeed','f',0], ['pitchspeed','f',0], ['yawspeed','f',0]] },
  33: { name: 'GLOBAL_POSITION_INT', crcExtra: 104, fields: [['time_boot_ms','I',0], ['lat','i',0], ['lon','i',0], ['alt','i',0], ['relative_alt','i',0], ['vx','h',0], ['vy','h',0], ['vz','h',0], ['hdg','H',0]] },
  36: { name: 'SERVO_OUTPUT_RAW', crcExtra: 222, fields: [['time_usec','I',0], ['servo1_raw','H',0], ['servo2_raw','H',0], ['servo3_raw','H',0], ['servo4_raw','H',0], ['servo5_raw','H',0], ['servo6_raw','H',0], ['servo7_raw','H',0], ['servo8_raw','H',0], ['port','B',0], ['servo9_raw','H',0], ['servo10_raw','H',0], ['servo11_raw','H',0], ['servo12_raw','H',0], ['servo13_raw','H',0], ['servo14_raw','H',0], ['servo15_raw','H',0], ['servo16_raw','H',0]] },
  65: { name: 'RC_CHANNELS', crcExtra: 118, fields: [['time_boot_ms','I',0], ['chan1_raw','H',0], ['chan2_raw','H',0], ['chan3_raw','H',0], ['chan4_raw','H',0], ['chan5_raw','H',0], ['chan6_raw','H',0], ['chan7_raw','H',0], ['chan8_raw','H',0], ['chan9_raw','H',0], ['chan10_raw','H',0], ['chan11_raw','H',0], ['chan12_raw','H',0], ['chan13_raw','H',0], ['chan14_raw','H',0], ['chan15_raw','H',0], ['chan16_raw','H',0], ['chan17_raw','H',0], ['chan18_raw','H',0], ['chancount','B',0], ['rssi','B',0]] },
  74: { name: 'VFR_HUD', crcExtra: 20, fields: [['airspeed','f',0], ['groundspeed','f',0], ['alt','f',0], ['climb','f',0], ['heading','h',0], ['throttle','H',0]] },
  147: { name: 'BATTERY_STATUS', crcExtra: 154, fields: [['current_consumed','i',0], ['energy_consumed','i',0], ['temperature','h',0], ['voltages','H',10], ['current_battery','h',0], ['id','B',0], ['battery_function','B',0], ['type','B',0], ['battery_remaining','b',0], ['time_remaining','i',0], ['charge_state','B',0], ['voltages_ext','H',4], ['mode','B',0], ['fault_bitmask','I',0]] },
  148: { name: 'AUTOPILOT_VERSION', crcExtra: 178, fields: [['capabilities','Q',0], ['uid','Q',0], ['flight_sw_version','I',0], ['middleware_sw_version','I',0], ['os_sw_version','I',0], ['board_version','I',0], ['vendor_id','H',0], ['product_id','H',0], ['flight_custom_version','B',8], ['middleware_custom_version','B',8], ['os_custom_version','B',8], ['uid2','B',18]] },
  242: { name: 'HOME_POSITION', crcExtra: 104, fields: [['latitude','i',0], ['longitude','i',0], ['altitude','i',0], ['x','f',0], ['y','f',0], ['z','f',0], ['q','f',4], ['approach_x','f',0], ['approach_y','f',0], ['approach_z','f',0], ['time_usec','Q',0]] },
  253: { name: 'STATUSTEXT', crcExtra: 83, fields: [['severity','B',0], ['text','c',50], ['id','H',0], ['chunk_seq','B',0]] },
};
