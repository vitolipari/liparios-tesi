import {ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, OnInit, signal, ViewChild} from '@angular/core';
import {PageTitleComponent} from '../../components/page-title.component/page-title.component';
import {ActivatedRoute, Router} from '@angular/router';
import {DeviceSmallType, DeviceType, isSensorDevice, VOID_ZONE, ZoneType} from '../devices/devices.models';
import {PermissionService} from '../../services/permission.service';
import {firstValueFrom, Subscription} from 'rxjs';
import {DeviceStoreService} from '../devices/device-store';
import {RoomsApiService} from '../rooms/rooms-api';
import {getLastElementOr} from '../../utils/array-util';
import {SwitcherComponent} from '../../components/switcher/switcher.component';
import {emoj} from '../../utils/string-utils';
import moment from 'moment/moment';
import {timestampInMilliseconds} from '../../utils/time-utils';
import {DEVICE_STATUS_MAX_AGE_MS} from '../devices/devices.page';
import {Button} from 'primeng/button';
import {InputText} from 'primeng/inputtext';
import {FormBuilder, FormsModule, Validators} from '@angular/forms';
import {Checkbox, CheckboxChangeEvent} from 'primeng/checkbox';
import {Drawer} from 'primeng/drawer';
import {DeviceBlockComponent} from '../../components/device-block/device-block.component/device-block.component';
import {PageMenu} from '../../components/page-menu/page-menu';
import {DeleteConfirmComponent} from '../../components/delete-confirm-component/delete-confirm-component';
import {GaugeMeteredComponent} from '../../components/gauge-metered.component/gauge-metered.component';
import {RoomInfoGaugeType} from '../rooms/rooms.page';

@Component({
  selector: 'app-room.page',
    imports: [
        PageTitleComponent,
        // SwitcherComponent,
        Button,
        InputText,
        FormsModule,
        // Checkbox,
        Drawer,
        DeviceBlockComponent,
        PageMenu,
        DeleteConfirmComponent,
        GaugeMeteredComponent
    ],
  templateUrl: './room.page.html',
  styleUrl: './room.page.css',
})
export class RoomPage implements OnInit, OnDestroy {


    // selectedDevices: DeviceType[] = [];
    selectedDevices: number[] = [];
    openConfirmDeletion: boolean = false;

    private readonly router = inject(Router);
    private readonly route = inject(ActivatedRoute);
    private readonly permissionService = inject(PermissionService);
    private readonly deviceStore = inject(DeviceStoreService);
    private deviceUpdates: Subscription | null = null;      // aggiornamenti dalla WebSocket unica dell'app
    private readonly roomsApi = inject(RoomsApiService);
    private readonly fb = inject(FormBuilder);


    room: ZoneType = {...VOID_ZONE};    // copia: ngModel e WebSocket non devono modificare la costante condivisa
    readonly errors = signal<{name:string; picture: string, devices: number[];} | null>({name: 'Nuova Stanza', picture: '', devices: []});

    readonly isInDetailsMode = signal<boolean>(false);
    readonly isInEditMode = signal<boolean>(false);

    readonly isInDeleteRoomInWaiting = signal<boolean>(false);
    readonly isInLinkRoomInWaiting = signal<boolean | null>(false);

    readonly devicesLoading = signal(false);
    readonly roomDataLoading = signal(false);
    // readonly availableDevices = signal<DeviceType[]>([]);
    availableDevices: DeviceType[] = [];
    // readonly isDeviceStatusInWaiting = signal<{ id: number | string; inWaiting: boolean }[]>([{
    //     id: 0,
    //     inWaiting: false
    // }]);
    readonly devicesError = signal<string | null>(null);
    isDeviceWaiting = signal<boolean>(false);

    // funzione e non computed: room non è un signal, il computed non si ricalcolerebbe mai
    protected readonly isReadyToSet = () => (
        this.room.name.trim().length > 0
        // && this.data().availableDevices.length > 0
    );
    protected readonly isSavingInWait = signal<boolean>(false);



    readonly info = signal<RoomInfoGaugeType[]>([]);
    readonly isInfoInWait = signal<boolean>(true);




    readonly routeInfo = this.route.snapshot.data; // oggetto data della rotta = accessControl.permission
    readonly pathVariables = this.route.snapshot.params; // oggetto con i pathVariables
    readonly routeParamater = this.route.snapshot.queryParams; // oggetto con la query string
    readonly navigationData = this.router.currentNavigation()?.extras.state;    // passato dalla navigazione


    @ViewChild("roomName", {static: true, read: ElementRef}) roomName!: ElementRef<HTMLInputElement>;


    readonly roomForm = this.fb.nonNullable.group({
        roomName: ['', [Validators.required]],
        devices: ['', []]
    });
    protected readonly inWaiting = signal<boolean>(false);
    isDevicePanel: boolean = false;

    constructor(private cdr: ChangeDetectorRef) {
        console.log('RoomPage constructor');


            if( !this.navigationData || !this.navigationData['details'] ) {



                if(!!this.pathVariables['id']) {
                    // arrivato da url
                    console.log('Stanza da navigazione URL');

                    console.log('dati della room assenti, parte la chiamata');

                    this.roomDataLoading.set(true);
                    // subito in dettaglio: durante la lettura si vede «Caricamento dati», non la pagina di una stanza nuova
                    this.isInDetailsMode.update(() => true);

                    firstValueFrom(this.roomsApi.searchRooms({id: this.pathVariables['id']}))
                        .then((rooms: ZoneType[]) => {

                            console.log('caricati i dati della room attuale '+ this.pathVariables['id']);

                            let dataRoom = rooms.reduce(getLastElementOr, null);

                            this.room = {
                                ...this.room,
                                ...dataRoom,
                                picture: rooms.reduce(getLastElementOr, {picture: ''}).picture,
                                name: rooms.reduce(getLastElementOr, {name: 'Nessuna Stanza'}).name,
                                // senza dispositivi il Core manda device_list null
                                device_list: dataRoom?.device_list || '',
                                // li cerca loadOwnedDevices; con una lista vuota, messa prima dalla WebSocket, il suo every li salterebbe
                                devices: undefined
                            };

                            this.roomForm.controls.roomName.setValue(this.room.name);

                            // alla fine del caricamento caricare i device
                            return this.loadOwnedDevices();
                        })
                        .then(() => {

                            // caricamento di tutti i canali dei dispositivi
                            firstValueFrom(this.roomsApi.loadChannels( parseInt(''+ this.room.id) ))
                                .then((channelStatus: {id: number; name: string; channel: string[]; status: Array<number | string | boolean | null>; unit: Array<string> | null;}[]) => {
                                    channelStatus
                                        .map((deviceChannelsAndStatuses: {id: number; name: string; channel: string[]; status: Array<number | string | boolean | null>; unit: Array<string> | null;}) => {
                                            deviceChannelsAndStatuses.channel
                                                // tutti i canali del dispositivo corrente
                                                .forEach((channel: string) => {

                                                    let index: number = deviceChannelsAndStatuses.channel.indexOf( channel );
                                                    let value: number = parseFloat(''+ (deviceChannelsAndStatuses.status || [])[index]);
                                                    // un canale senza valore numerico (null, acceso/spento, testo) non entra nella media
                                                    if( isNaN(value) ) {
                                                        return;
                                                    }

                                                    let targetInfo = this.info().find((channelInfo: RoomInfoGaugeType) => (channelInfo.roomID === this.room.id) && (channelInfo.channel === channel));
                                                    if( !!targetInfo ) {
                                                        targetInfo.list.push( value );
                                                    }
                                                    else {
                                                        this.info().push({
                                                            roomID: parseInt(''+ this.room.id),
                                                            channel: channel,
                                                            list: [ value ],
                                                            average: 0,
                                                            minimo: 0,
                                                            massimo: 0,
                                                            angolo: 0,
                                                            unit:
                                                                ((!!deviceChannelsAndStatuses.unit) && (!!Array.isArray(deviceChannelsAndStatuses.unit)))
                                                                    ? deviceChannelsAndStatuses.unit[index]
                                                                    : ''
                                                            ,
                                                        });
                                                    }


                                                })
                                            ;


                                        })
                                    ;

                                    this.info()
                                        .forEach((i: RoomInfoGaugeType) => {
                                            i.average = i.list.reduce((average: number, value: number) => average + value, 0) / i.list.length
                                            i.average = Math.floor(i.average * 100) / 100;
                                            i.minimo = Math.min(...i.list);
                                            i.massimo = Math.max(...i.list);
                                            i.angolo = (
                                                Math.floor(
                                                    (
                                                        (i.average - i.minimo)
                                                        *
                                                        (-180 / (i.massimo - i.minimo || 1))
                                                    ) * 100
                                                ) / 100
                                            ) -90;
                                        })
                                    ;

                                    console.log('info da controllare');
                                    console.log(this.info());


                                    this.info.set([...this.info()]);

                                    // array nuovo: il signal avvisa la pagina anche per le stanze che rispondono dopo la prima
                                    this.isInfoInWait.set(false);


                                })
                                .catch((e: any) => {
                                    console.log(`errore in loadAllRooms: canali della stanza ${ parseInt(''+ this.room.id) }`);
                                    console.log(e);
                                    this.isInfoInWait.set(false);
                                })
                            ;



                        })
                        .then(() => {
                            this.roomDataLoading.set(false);
                        })
                        .catch((error: unknown) => {
                            console.log('errore in RoomPage: lettura della stanza o dei suoi dispositivi da URL');
                            console.log(error);
                            this.roomDataLoading.set(false);
                        })
                    ;


                    this.isInfoInWait.set(true);



                }
                else {
                    // new-room
                    console.log('Nuova stanza');
                    this.loadAvailableDevices()

                }

            }
            else {

                // arrivato dalla navigazione
                console.log('Stanza da navigazione');

                this.inWaiting.set(true);
                this.roomDataLoading.set(true);
                // arrivato da navigazione interna es.: arrivato dalla pagina rooms
                // subito in dettaglio: durante la lettura si vede «Caricamento dati», non la pagina di una stanza nuova
                this.isInDetailsMode.update(() => true);
                this.room = {
                    ...this.room,
                    ...(this.navigationData!['details'] as ZoneType),
                    // devices: devices
                };
                this.roomForm.controls.roomName.setValue(this.room.name);
                this.loadOwnedDevices()
                    .then((devices: DeviceType[]) => {

                        this.roomDataLoading.set(false);
                        this.inWaiting.set(false);
                        console.log(devices);
                        console.log(this.availableDevices);
                        console.log(this.room);

                    })
                    .catch((error: unknown) => {
                        console.log('errore in RoomPage: dispositivi della stanza arrivata dalla navigazione');
                        console.log(error);
                        // i dispositivi della pagina delle stanze hanno solo l'id: il dettaglio non li può mostrare
                        this.room = {...this.room, devices: []};
                        this.roomDataLoading.set(false);
                        this.inWaiting.set(false);
                    })
                ;

                this.info.set( this.navigationData['info'] );
                this.isInfoInWait.set(false);


            }
        // }
        // else {
        //
        // }



    }

    ngOnInit(): void {

        // i valori di un dispositivo che ha cambiato lo stato o il valore di un canale arrivano dalla WebSocket unica
        // dell'app (DeviceStoreService): si uniscono a quello della stanza con lo stesso id
        this.deviceUpdates = this.deviceStore.deviceUpdates.subscribe((updatedDevice: Partial<DeviceType>) => {
            this.room.devices =
                (this.room.devices || [])
                    .map((device: DeviceType) => (device.id === updatedDevice.id) ? {...device, ...updatedDevice} : device)
            ;
            this.cdr.markForCheck();
        });

        // this.devicesLoading.set(true);

        if( !this.permissionService.hasPermission(this.routeInfo["accessControl"].permission) ) {
            // per qualche strano motivo questo componente é stato instanziato senza permesso
            // TODO da notificare e loggare
        }


    }


    /**
     * Carica i dispositivi posseduti dalla stanza
     */
    loadOwnedDevices(): Promise<DeviceType[]> {
        this.isDeviceWaiting.set(true);

        if( (this.room.devices || [{id: 0} as DeviceType]).every((rd: DeviceType) => !!rd.name) ) {
            console.log('loadOwnedDevices | tutti i devices hanno il name');
            return Promise.resolve(this.room.devices as DeviceType[]);
        }
        else {
            console.log(`loadOwnedDevices | caricamento dei devices ${ this.room.device_list.split(',') }`);
            console.log(this.room);
            console.log(this.room.device_list);
            console.log(this.room.device_list.split(','));
            // i dispositivi della stanza dall'elenco condiviso, invece di una ricerca al Core
            return (
                this.deviceStore.loadDevices()
                    .then((allDevices: DeviceType[]) => {

                        let devices: DeviceType[] =
                            allDevices
                                .filter((device: DeviceType) => this.room.device_list.split(',').includes(''+ device.id))
                        ;
                        console.log('device cercati');
                        console.log(devices);

                        this.room.devices = devices;

                        return devices;
                    })
                    .catch((error: unknown) => {
                        console.log('errore in loadOwnedDevices');
                        console.log(error);

                        this.isDeviceWaiting.set(false);
                        return Promise.reject(error);
                    })
            )
        }


    }

    /**
     * Carica i dispositivi disponibili per la stanza
     */
    loadAvailableDevices(): Promise<DeviceType[]> {
        this.isDeviceWaiting.set(true);

        return (
            this.deviceStore.loadDevices()
                .then((devices: DeviceType[]) => {

                    console.log('device tutti');
                    console.log(devices);
                    console.log(devices.filter((device: DeviceType) => ((device.where.length === 0) || (!device.where) || (device.where.reduce(getLastElementOr, {id: 0}).id === -1))));

                    this.availableDevices =
                        devices
                            .filter((device: DeviceType) => ((device.where.length === 0) || (!device.where) || (device.where.reduce(getLastElementOr, {id: 0}).id === -1)))
                    ;

                    this.isDeviceWaiting.set(false);
                    console.log('dispositivi arrivati per la nuova stanza');
                    console.log( this.availableDevices );
                    return this.availableDevices;
                })
                .catch((error: unknown) => {
                    console.log('errore in loadAvailableDevices della pagina della stanza');
                    console.log(error);

                    this.isDeviceWaiting.set(false);
                    return Promise.reject(error);
                })
        );
    }


    toggleSelctedDevice(toggledDevice: DeviceType, event: boolean) {
        const devicesInRoom: DeviceType[] = (this.room.devices as DeviceType[]) ?? [];
        let devices: DeviceType[] = [];
        if(!!event) {

            if(!!this.isDeviceInRoom(toggledDevice)) {
                // non dovrebbe accadere MAI
            }
            else {
                // metti la spunta a un dispositivo disponibile
                this.availableDevices =
                    this.availableDevices
                        .filter((available: DeviceType) => available.id !== toggledDevice.id);
                ;
                devices = [...devicesInRoom, toggledDevice];
            }


        }
        else {
            if(!!this.isDeviceInRoom(toggledDevice)) {
                // togli la spunta da un dispositivo della stannza
                devices = devicesInRoom.filter((d: DeviceType) => String(d.id) !== String(toggledDevice.id));
                this.availableDevices = [...this.availableDevices, toggledDevice];
            }
            else {
                // non dovrebbe accadere MAI
            }

        }


        this.room = {
            ...this.room,
            devices: devices,
            device_list: devices.map((d: DeviceType) => d.id).join(',')
        };

    }



    isDeviceInRoom(device: DeviceType): boolean {
        return ((this.room?.devices as DeviceType[]) ?? [])
            .some((d: DeviceType) => String(d.id) === String(device.id));
    }


    hasPermission(permission: string): boolean {
        return this.permissionService.hasPermission(permission);
    }




    editData() {
        this.loadAvailableDevices();
        this.isInEditMode.update(() => true);
        this.isInDetailsMode.update(() => false);
    }


    editRoom() {
        console.log('nuovi dati della stanza');
        console.log( this.room);
        this.inWaiting.update(() => true);



        firstValueFrom(this.roomsApi.editRoom( this.room ))
            .then((room: ZoneType) => {

                // dispositivi entrati o usciti dalla stanza: la lista condivisa si rilegge alla prossima pagina che la chiede
                this.deviceStore.forgetDevices();
                this.room = {...this.room, ...room};

                this.router.navigate(['rooms-page'], {
                    queryParams: {},
                    state: {
                        details: room
                    }
                });


            })
            .catch((error: unknown) => {
                console.log('errore in editRoom della pagina della stanza: salvataggio');
                console.log(error);
                this.inWaiting.update(() => false);

                const candidate = error as {error?: {error?: string}; message?: string};
                this.devicesError.set(
                    candidate.error?.error ?? candidate.message ?? 'Impossibile caricare i dispositivi'
                );
                this.devicesLoading.set(false);
            });


    }

    onImageSelected(event: Event) {
        console.log('immagine selezionata');

        const input = event.target as HTMLInputElement;

        if (!input.files || input.files.length === 0) {
            return;
        }

        const file = input.files[0];

        if (!file.type.startsWith('image/')) {
            alert('Puoi caricare solo immagini');
            return;
        }

        const maxSizeMb = 5;
        if (file.size > maxSizeMb * 1024 * 1024) {
            alert(`Immagine troppo grande. Massimo ${maxSizeMb}MB`);
            return;
        }

        // this.profileImageFile = file;

        const reader = new FileReader();
        reader.onload = () => {

            this.room = {
                ...this.room,
                picture: reader.result as string
            };
            // console.log( this.previewUrl );
            this.cdr.detectChanges();

        };

        reader.readAsDataURL(file);

    }



    protected duplicate() {

    }


    goToMatterPage() {
        this.router.navigate(['matter-bridge'], {
            queryParams: { from: 'devices-page' },
            state: {}
        });
    }


    protected confirmDeleteRoom() {
        this.isInDeleteRoomInWaiting.update(() => true);
        firstValueFrom(this.roomsApi.deleteRooms([this.room]))
            .then(() => {
                // i dispositivi della stanza restano senza stanza: la lista condivisa si rilegge
                this.deviceStore.forgetDevices();
                this.isInDeleteRoomInWaiting.update(() => false);
                this.router.navigate(['/rooms-page']);
                // window.location.reload();
            })
            .catch((e) => {
                console.log('errore in confirmDeleteRoom: eliminazione della stanza');
                console.log(e);
                this.isInDeleteRoomInWaiting.update(() => false);
            })
        ;
    }

    addNewRoom() {
        console.log(`name: ${ this.room.name }`);
        console.log(this.room);
        // un secondo tocco su «conferma» non crea una seconda stanza
        this.isSavingInWait.set(true);

        return firstValueFrom(this.roomsApi.newRoom(this.room))
            .then((newId: number) => {
                // i dispositivi scelti entrano nella stanza nuova: la lista condivisa si rilegge
                this.deviceStore.forgetDevices();
                this.router.navigate(
                    ['/rooms-page'],
                    {
                        state: {
                            from: 'newRoomPage',
                            newId: newId
                        }
                    }
                );
            })
            .catch((error: unknown) => {
                console.log('errore in addNewRoom della pagina della stanza: creazione');
                console.log(error);
                this.isSavingInWait.set(false);
            });

    }

    isOwned = (device: DeviceType) => !!this.room.devices?.find((od: DeviceType) => od.id === device.id);

    protected delete() {
        this.openConfirmDeletion = true;
    }
    // per <delete-confirm-component>: arrow function, così il componente le chiama senza perdere il this
    // la lista condivisa si rilegge alla prossima pagina che la chiede, anche se l'eliminazione non riesce
    protected readonly deleteRoomByIDs = (ids: number[]) => {
        this.deviceStore.forgetDevices();
        return this.roomsApi.deleteRooms([this.room]);
    };
    protected readonly exitToRooms = () => this.router.navigate(['/rooms-page']);

    // uscendo dalla pagina l'iscrizione si chiude, altrimenti a ogni nuova apertura se ne aggiungerebbe un'altra
    ngOnDestroy(): void {
        if( !!this.deviceUpdates ) {
            this.deviceUpdates.unsubscribe();
        }
    }

}
